// Upload people (Employees page): Jitin & Co.'s monthly salary workbook as it is, or the people template. The file is read in the
// browser (data/hrms/bulk.ts), every row is shown as New / Update / Skip, and only "Save" writes (POST /api/hrms/people/bulk).
import { useRef, useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { Modal } from '../../components/ui/overlays';
import { Button } from '../../components/ui/Button';
import { DataTable } from '../../components/ui/DataTable';
import { StatusPill } from '../../components/ui/StatusPill';
import { StepNo } from '../../components/ui/states';
import { toast } from '../../components/ui/feedback';
import { inrExact } from '../../utils/money';
import { loadXlsx } from '../../utils/xlsxLazy';
import { readPeopleWorkbook, templateSheet, TEMPLATE_HELP, type BulkRead, type BulkRow, type Cell } from '../../data/hrms/bulk';
import { grossRate, TYPE_LABEL, type Employee } from '../../data/hrms/model';
import { savePeople } from '../../data/hrms/api';

interface Props { open: boolean; onClose: () => void; existing: Employee[]; onSaved: (people: Employee[]) => void }

export function UploadPeopleModal({ open, onClose, existing, onSaved }: Props) {
  const [read, setRead] = useState<(BulkRead & { file: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const template = async () => {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(templateSheet() as (string | number)[][]), 'People');
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(TEMPLATE_HELP), 'How to fill');
    X.writeFile(wb, 'Employees upload template.xlsx');
  };
  const pick = async (f: File) => {
    setBusy(true);
    try {
      const X = await loadXlsx();
      const wb = X.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const sheets = wb.SheetNames.map((name) => ({ name, rows: X.utils.sheet_to_json<Cell[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' }) }));
      const r = readPeopleWorkbook(sheets, existing);
      if (r.error) toast(`${f.name}: ${r.error}`);
      setRead({ ...r, file: f.name });
    } catch (e) { toast(`${f.name}: ${e instanceof Error ? e.message : 'not read'}`); } finally { setBusy(false); }
  };
  const rows = read?.rows ?? [];
  const toSave = rows.filter((r) => r.action !== 'skip');
  const nNew = rows.filter((r) => r.action === 'new').length, nUpd = rows.filter((r) => r.action === 'update').length;
  const save = async () => {
    if (!toSave.length) return;
    setBusy(true);
    try {
      const people = toSave.map((r) => r.employee);
      const res = await savePeople(people);
      toast(`${res.added} added, ${res.changed} changed. Upload the documents later on each person.`);
      onSaved(people); setRead(null); onClose();
    } catch (e) { toast(`Not saved: ${e instanceof Error ? e.message : 'error'}`); } finally { setBusy(false); }
  };
  const close = () => { setRead(null); onClose(); };

  return (
    <Modal open={open} onClose={close} width={read ? 960 : 560} dirty={!!read} title="Upload people"
      subtitle={read ? `${read.file} · ${read.source === 'jitin' ? `Jitin sheet: ${read.sheets.join(', ')}` : 'People template'}` : 'Use the Jitin salary sheet as it is, or the template.'}
      footer={<div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-600">{read ? `${nNew} new · ${nUpd} to update · ${rows.length - toSave.length} no change` : ''}</span>
        <div className="flex gap-2">
          {read && <Button onClick={() => setRead(null)}>Pick another file</Button>}
          <Button variant="primary" busy={busy} disabled={!toSave.length} onClick={() => void save()}>{toSave.length ? `Save ${toSave.length} people` : 'Save'}</Button>
        </div>
      </div>}>
      <input ref={fileRef} type="file" accept=".xls,.xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
      {!read ? (
        <div className="space-y-4">
          <ol className="space-y-2 text-sm text-slate-800">
            <li className="flex gap-2"><StepNo n={1} />Pick the monthly attendance and salary workbook from Jitin &amp; Co. The page reads its on-roll, off-roll and contractor salary sheets.</li>
            <li className="flex gap-2"><StepNo n={2} />Or download the template, fill one row for each person, and pick it.</li>
            <li className="flex gap-2"><StepNo n={3} />Check the list. Then select Save.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<FileUp size={16} />} busy={busy} onClick={() => fileRef.current?.click()}>Pick a file</Button>
            <Button icon={<Download size={16} />} onClick={() => void template()}>Download template</Button>
          </div>
          <p className="text-xs text-slate-600">A person already on the list (same EC, else same name) is updated. Empty cells change nothing. Documents, exit and status are not changed. People from the Jitin sheet are saved as Active: upload their documents later.</p>
        </div>
      ) : (
        <DataTable label="People in the file" rows={rows} rowKey={(r: BulkRow) => `${r.sheet}-${r.line}`} limit={40} minWidth={860}
          empty="No people found in the file."
          columns={[
            { key: 'a', label: '', cell: (r) => <StatusPill size="sm" dot toneName={r.action === 'new' ? 'positive' : r.action === 'update' ? 'info' : 'neutral'}>{r.action === 'new' ? 'New' : r.action === 'update' ? 'Update' : 'No change'}</StatusPill> },
            { key: 'n', label: 'Employee', main: true, cell: (r) => <span><span className="block text-slate-900">{r.employee.name}</span><span className="text-xs text-slate-500">{r.employee.code} · {TYPE_LABEL[r.employee.type]}{r.employee.designation ? ` · ${r.employee.designation}` : r.employee.grade ? ` · ${r.employee.grade}` : ''}</span></span> },
            { key: 'j', label: 'Joined', wideOnly: true, cell: (r) => r.employee.doj },
            { key: 'g', label: 'Gross rate (₹)', num: true, cell: (r) => inrExact(grossRate(r.employee)) },
            { key: 'p', label: 'PF / ESI', wideOnly: true, cell: (r) => (r.employee.type === 'onroll' ? `${r.employee.pfOn ? 'PF' : 'No PF'} · ${r.employee.esiOn ? 'ESI' : 'No ESI'}` : '') },
            { key: 'c', label: 'Notes', cell: (r) => <span className="text-xs text-slate-600">{[r.why, r.action === 'update' ? `Changes: ${r.changes.join(', ')}` : '', ...r.warnings].filter(Boolean).join(' ')}</span> },
          ]} />
      )}
    </Modal>
  );
}
