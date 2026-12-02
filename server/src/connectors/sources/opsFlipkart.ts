// ----------------------------------------------------------------------------
// Flipkart from Ops' stored copy (BigQuery dataset `ops`, asia-south1), READ ONLY.
//
// Ops reads the Flipkart Seller API every 30 minutes (fk_order_items, one row per order item, newest copy in the
// _latest view) and stores the Seller Hub uploads its daily Mac Chrome task posts: ads (fk_ads_product per product,
// fk_ads_campaign per campaign and day) and the monthly Earnings Summary (fk_settlement, order id earnings-YYYY-MM).
// The MIS reads these instead of calling Flipkart itself: one source for both portals, fresher, and no 20 s API
// budget. Every query passes assertSelectOnly (opsBq.ts). An upload table that does not exist yet answers [].
// ----------------------------------------------------------------------------

import { opsQuery } from './opsBq.js';
import type { FkAdsRow, FkOrderLine } from '../slots/map/flipkart.js';

const n = (v: string | null | undefined) => { const x = parseFloat(String(v ?? '')); return Number.isFinite(x) ? x : 0; };

/** Order lines by IST order day, from..to (inclusive). `through` = the last time Ops loaded Flipkart orders. */
export async function opsFlipkartOrders(from: string, to: string): Promise<{ lines: FkOrderLine[]; loadedAt: string | null }> {
  const [rows, meta] = await Promise.all([
    // Identical lines grouped (count in k) to keep the answer small; cancelled = status or Ops' filter type, as in Ops.
    opsQuery(
      `SELECT CAST(date AS STRING) AS d, sku, CAST(quantity AS STRING) AS q, IFNULL(status, '') AS st,
              CAST(COALESCE(NULLIF(customer_price, 0), NULLIF(selling_price, 0), total_price, 0) AS STRING) AS p,
              LOGICAL_OR(IFNULL(filter_type, '') = 'cancelled') AS cx, CAST(COUNT(*) AS STRING) AS k
       FROM fk_order_items_latest
       WHERE date BETWEEN DATE(@from) AND DATE(@to)
       GROUP BY 1, 2, 3, 4, 5`,
      { from, to },
    ),
    opsQuery(`SELECT CAST(MAX(loaded_at) AS STRING) AS loaded FROM fk_order_items`),
  ]);
  return {
    lines: rows.map((r) => ({ date: String(r.d ?? ''), sku: r.sku ? String(r.sku) : null, quantity: Math.max(0, n(r.q)), status: String(r.st ?? ''), price: n(r.p),
      cancelled: String(r.cx) === 'true', lines: Math.max(1, n(r.k)) })),
    loadedAt: meta[0]?.loaded ? String(meta[0].loaded) : null,
  };
}

const missingTable = (e: unknown) => /not found|Not found: Table/i.test(e instanceof Error ? e.message : String(e));

async function adsRows(table: 'fk_ads_product' | 'fk_ads_campaign', from: string, to: string): Promise<FkAdsRow[]> {
  try {
    const rows = await opsQuery(
      `SELECT CAST(IFNULL(date_from, date) AS STRING) AS f, CAST(IFNULL(date_to, date) AS STRING) AS t,
              ${table === 'fk_ads_product' ? 'sku, ANY_VALUE(product_title) AS nm' : 'CAST(NULL AS STRING) AS sku, CAST(NULL AS STRING) AS nm'},
              CAST(SUM(spend) AS STRING) AS c
       FROM ${table}
       WHERE IFNULL(date_from, date) <= DATE(@to) AND IFNULL(date_to, date) >= DATE(@from)
       GROUP BY ${table === 'fk_ads_product' ? '1, 2, 3' : '1, 2'}`,
      { from, to },
    );
    return rows.map((r) => ({ from: String(r.f ?? ''), to: String(r.t ?? ''), sku: r.sku ? String(r.sku) : null, name: r.nm ? String(r.nm) : null, spend: n(r.c) }));
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
}

/** Flipkart Ads rows overlapping from..to: per product (FSN report) and per campaign (daily feed). */
export async function opsFlipkartAds(from: string, to: string): Promise<{ product: FkAdsRow[]; campaign: FkAdsRow[] }> {
  const [product, campaign] = await Promise.all([adsRows('fk_ads_product', from, to), adsRows('fk_ads_campaign', from, to)]);
  return { product, campaign };
}

/** The month's Seller Hub Earnings Summary row (a cross-check): fees before GST and ads, ₹ positive. Null = not posted. */
export async function opsFlipkartEarnings(periodKey: string): Promise<{ fees: number; ads: number; sale: number } | null> {
  try {
    const rows = await opsQuery(
      `SELECT CAST(SUM(ABS(IFNULL(commission, 0)) + ABS(IFNULL(fixed_fee, 0)) + ABS(IFNULL(collection_fee, 0))
                   + ABS(IFNULL(shipping_fee, 0)) + ABS(IFNULL(reverse_shipping, 0))) AS STRING) AS fees,
              CAST(SUM(ABS(IFNULL(ads, 0))) AS STRING) AS ads, CAST(SUM(IFNULL(sale, 0)) AS STRING) AS sale, COUNT(*) AS k
       FROM fk_settlement WHERE order_id = @id`,
      { id: `earnings-${periodKey}` },
    );
    const r = rows[0];
    if (!r || !n(r.k)) return null;
    return { fees: n(r.fees), ads: n(r.ads), sale: n(r.sale) };
  } catch (e) {
    if (missingTable(e) || /Unrecognized name: ads/i.test(String(e))) return null;
    throw e;
  }
}
