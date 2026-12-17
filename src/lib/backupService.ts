import {
  db,
  collection,
  doc,
  getDocs,
  writeBatch,
  logActivity,
} from './firebase';
import { HistoryItem } from '../types';

export type BackupCollectionKey =
  | 'transactions'
  | 'repairs'
  | 'products'
  | 'debts'
  | 'activity_logs'
  | 'app_settings';

export interface FullBackupPayload {
  version: number;
  appName: string;
  exportedAt: string;
  exportedBy: string;
  counts: Record<BackupCollectionKey, number>;
  collections: Record<BackupCollectionKey, Array<{ id: string; data: Record<string, any> }>>;
}

export interface DeliveredBackupFile {
  filename: string;
  content: string;
  mimeType: string;
  method: 'android_bridge' | 'browser_download';
  recordCount: number;
}

/**
 * Parses Firestore Timestamp, Date, ISO string, DD/MM/YYYY, or YYYY-MM-DD (in local time) safely.
 */
export function resolveFlexibleTimestamp(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val.toDate === 'function') {
    const d = val.toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val.toMillis === 'function') {
    const d = new Date(val.toMillis());
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000);
  }
  if (typeof val._seconds === 'number') {
    return new Date(val._seconds * 1000);
  }
  if (typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    // Pure YYYY-MM-DD -> local midnight (avoid UTC shift)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T00:00:00`);
      return isNaN(d.getTime()) ? null : d;
    }
    // DD/MM/YYYY [optional time] (used by sellDate / legacy repair dates)
    const dmyMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/);
    if (dmyMatch) {
      const day = Number(dmyMatch[1]);
      const month = Number(dmyMatch[2]) - 1;
      const year = Number(dmyMatch[3]);
      if (dmyMatch[4]) {
        const dWithTime = new Date(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')} ${dmyMatch[4]}`);
        if (!isNaN(dWithTime.getTime())) return dWithTime;
      }
      const d = new Date(year, month, day);
      return isNaN(d.getTime()) ? null : d;
    }
    const parsed = new Date(trimmed);
    return isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function formatIsoSafe(val: any): string {
  const d = resolveFlexibleTimestamp(val);
  return d ? d.toISOString() : '';
}

export function formatLocalReadable(val: any): string {
  const d = resolveFlexibleTimestamp(val);
  if (!d) return '';
  return (
    d.toLocaleDateString('en-GB') +
    ' ' +
    d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
}

export function csvCell(val: any): string {
  if (val === null || val === undefined) return '""';
  const str = String(val).replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

export function formatHistoryArray(history?: HistoryItem[]): string {
  if (!Array.isArray(history) || history.length === 0) return '';
  return history
    .map((h) => {
      const t = h.time ? formatLocalReadable(h.time) || h.time : '';
      return `[${t} | ${h.by || 'Unknown'}] ${h.msg || ''}`;
    })
    .join(' || ');
}

function getRecordSortMillis(data: Record<string, any>): number {
  const candidate =
    data.timestamp ||
    data.exactDate ||
    data.updatedAt ||
    data.createdAt ||
    data.date ||
    data.sellDate;
  const d = resolveFlexibleTimestamp(candidate);
  return d ? d.getTime() : 0;
}

export function deliverBackupFile(
  filename: string,
  content: string,
  mimeType: string,
  recordCount: number
): DeliveredBackupFile {
  const finalContent = mimeType.includes('csv') && !content.startsWith('\uFEFF') ? '\uFEFF' + content : content;

  if (typeof window !== 'undefined' && window.AndroidApp) {
    if (typeof window.AndroidApp.saveBackupFile === 'function') {
      window.AndroidApp.saveBackupFile(finalContent, filename, mimeType);
      return { filename, content: finalContent, mimeType, method: 'android_bridge', recordCount };
    }
    if (mimeType.includes('csv') && typeof window.AndroidApp.saveCsvFile === 'function') {
      window.AndroidApp.saveCsvFile(finalContent, filename);
      return { filename, content: finalContent, mimeType, method: 'android_bridge', recordCount };
    }
  }

  const blob = new Blob([finalContent], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return { filename, content: finalContent, mimeType, method: 'browser_download', recordCount };
}

/**
 * 1. Activity Logs CSV (System Audit Trail)
 */
export async function exportActivityLogsCsv(
  actorName: string,
  options?: { startDate?: string; endDate?: string }
): Promise<DeliveredBackupFile> {
  const snap = await getDocs(collection(db, 'activity_logs'));
  const rows: Array<{ id: string; ts: number; data: Record<string, any> }> = [];

  const startTs = options?.startDate ? new Date(`${options.startDate}T00:00:00`).getTime() : null;
  const endTs = options?.endDate ? new Date(`${options.endDate}T23:59:59.999`).getTime() : null;

  snap.forEach((d) => {
    const data = d.data();
    const ts = getRecordSortMillis(data);
    if (startTs !== null && ts > 0 && ts < startTs) return;
    if (endTs !== null && ts > 0 && ts > endTs) return;
    rows.push({ id: d.id, ts, data });
  });

  rows.sort((a, b) => b.ts - a.ts);

  let csv = 'ID,TimestampISO,LocalTime,User,Action,Details\n';
  for (const r of rows) {
    csv +=
      [
        csvCell(r.id),
        csvCell(formatIsoSafe(r.data.timestamp)),
        csvCell(formatLocalReadable(r.data.timestamp)),
        csvCell(r.data.user || 'Unknown'),
        csvCell(r.data.action || ''),
        csvCell(r.data.details || ''),
      ].join(',') + '\n';
  }

  const today = new Date().toISOString().slice(0, 10);
  const delivered = deliverBackupFile(
    `MobileAnswer_ActivityLogs_${today}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    rows.length
  );
  await logActivity(actorName, 'Export Backup', `Activity Logs CSV (${rows.length} rows)`);
  return delivered;
}

/**
 * 2. Unified History Logs CSV (activity_logs + every card's embedded history[] array)
 */
export async function exportUnifiedHistoryLogsCsv(actorName: string): Promise<DeliveredBackupFile> {
  const [actSnap, txSnap, repSnap, prodSnap, debtSnap] = await Promise.all([
    getDocs(collection(db, 'activity_logs')),
    getDocs(collection(db, 'transactions')),
    getDocs(collection(db, 'repairs')),
    getDocs(collection(db, 'products')),
    getDocs(collection(db, 'debts')),
  ]);

  interface UnifiedLogRow {
    sortMs: number;
    timeIso: string;
    localTime: string;
    source: string;
    recordId: string;
    recordLabel: string;
    actor: string;
    action: string;
    details: string;
  }

  const unified: UnifiedLogRow[] = [];

  actSnap.forEach((d) => {
    const item = d.data();
    const dt = resolveFlexibleTimestamp(item.timestamp);
    unified.push({
      sortMs: dt ? dt.getTime() : 0,
      timeIso: dt ? dt.toISOString() : '',
      localTime: dt ? formatLocalReadable(dt) : '',
      source: 'activity_logs',
      recordId: d.id,
      recordLabel: 'System Audit',
      actor: item.user || 'Unknown',
      action: item.action || '',
      details: item.details || '',
    });
  });

  const collectEmbeddedHistory = (
    snap: typeof txSnap,
    sourceName: string,
    getLabel: (data: Record<string, any>) => string
  ) => {
    snap.forEach((d) => {
      const data = d.data();
      const label = getLabel(data);
      const history: HistoryItem[] = Array.isArray(data.history) ? data.history : [];
      for (const h of history) {
        const dt = resolveFlexibleTimestamp(h.time);
        unified.push({
          sortMs: dt ? dt.getTime() : 0,
          timeIso: dt ? dt.toISOString() : (h.time || ''),
          localTime: dt ? formatLocalReadable(dt) : (h.time || ''),
          source: `${sourceName}.history`,
          recordId: d.id,
          recordLabel: label,
          actor: h.by || 'Unknown',
          action: `${sourceName} History`,
          details: h.msg || '',
        });
      }
    });
  };

  collectEmbeddedHistory(txSnap, 'transactions', (d) => `${d.type || ''} | ${d.group || ''} | ${d.name || ''}`);
  collectEmbeddedHistory(repSnap, 'repairs', (d) => `VR:${d.vrno || ''} ${d.name || ''} (${d.model || ''})`);
  collectEmbeddedHistory(prodSnap, 'products', (d) => `${d.name || ''} (${d.status || ''})`);
  collectEmbeddedHistory(debtSnap, 'debts', (d) => `${d.customer || ''} - ${d.productName || ''}`);

  unified.sort((a, b) => b.sortMs - a.sortMs);

  let csv = 'TimeISO,LocalTime,Source,RecordID,RecordLabel,Actor,Action,Details\n';
  for (const row of unified) {
    csv +=
      [
        csvCell(row.timeIso),
        csvCell(row.localTime),
        csvCell(row.source),
        csvCell(row.recordId),
        csvCell(row.recordLabel),
        csvCell(row.actor),
        csvCell(row.action),
        csvCell(row.details),
      ].join(',') + '\n';
  }

  const today = new Date().toISOString().slice(0, 10);
  const delivered = deliverBackupFile(
    `MobileAnswer_AllHistoryLogs_${today}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    unified.length
  );
  await logActivity(actorName, 'Export Backup', `Unified History Logs CSV (${unified.length} entries)`);
  return delivered;
}

/**
 * 3. Transactions CSV (with embedded history logs & full financial metadata)
 */
export async function exportTransactionsCsv(actorName: string): Promise<DeliveredBackupFile> {
  const snap = await getDocs(collection(db, 'transactions'));
  const rows: Array<{ id: string; ts: number; data: Record<string, any> }> = [];
  snap.forEach((d) => {
    const data = d.data();
    rows.push({ id: d.id, ts: getRecordSortMillis(data), data });
  });
  rows.sort((a, b) => b.ts - a.ts);

  let csv =
    'ID,Type,Group,SubGroup,Name,Qty,Amount,UnitCost,CostAmount,DateISO,LocalDate,Voided,VoidedBy,Source,Note,HistoryLogs\n';
  for (const { id, data: item } of rows) {
    csv +=
      [
        csvCell(id),
        csvCell(item.type || ''),
        csvCell(item.group || ''),
        csvCell(item.subGroup || ''),
        csvCell(item.name || ''),
        item.qty ?? 1,
        item.amount || 0,
        item.unitCost || 0,
        item.costAmount || 0,
        csvCell(formatIsoSafe(item.date || item.exactDate)),
        csvCell(formatLocalReadable(item.date || item.exactDate)),
        item.voided ? 'true' : 'false',
        csvCell(item.voidedBy || ''),
        csvCell(item.source || 'tx'),
        csvCell(item.note || ''),
        csvCell(formatHistoryArray(item.history)),
      ].join(',') + '\n';
  }

  const delivered = deliverBackupFile(
    `MobileAnswer_Transactions_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    rows.length
  );
  await logActivity(actorName, 'Export Backup', `Transactions CSV (${rows.length} rows)`);
  return delivered;
}

/**
 * 4. Repairs CSV (with ID, remarks, timestamps, and history logs)
 */
export async function exportRepairsCsv(actorName: string): Promise<DeliveredBackupFile> {
  const snap = await getDocs(collection(db, 'repairs'));
  const rows: Array<{ id: string; ts: number; data: Record<string, any> }> = [];
  snap.forEach((d) => {
    const data = d.data();
    rows.push({ id: d.id, ts: getRecordSortMillis(data), data });
  });
  rows.sort((a, b) => b.ts - a.ts);

  let csv =
    'ID,VRNo,CustomerName,Phone,Location,Model,Issue,Remark,Status,Cost,Income,Date,CreatedAt,CollectedAt,HistoryLogs\n';
  for (const { id, data: item } of rows) {
    csv +=
      [
        csvCell(id),
        csvCell(item.vrno || ''),
        csvCell(item.name || ''),
        csvCell(item.phone || ''),
        csvCell(item.location || ''),
        csvCell(item.model || ''),
        csvCell(item.issue || ''),
        csvCell(item.remark || ''),
        csvCell(item.status || ''),
        item.cost || 0,
        item.income || 0,
        csvCell(item.date || ''),
        csvCell(formatIsoSafe(item.timestamp)),
        csvCell(formatIsoSafe(item.collectedAt)),
        csvCell(formatHistoryArray(item.history)),
      ].join(',') + '\n';
  }

  const delivered = deliverBackupFile(
    `MobileAnswer_Repairs_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    rows.length
  );
  await logActivity(actorName, 'Export Backup', `Repairs CSV (${rows.length} rows)`);
  return delivered;
}

/**
 * 5. Products CSV (with ID, dates, and history logs)
 */
export async function exportProductsCsv(actorName: string): Promise<DeliveredBackupFile> {
  const snap = await getDocs(collection(db, 'products'));
  const rows: Array<{ id: string; ts: number; data: Record<string, any> }> = [];
  snap.forEach((d) => {
    const data = d.data();
    rows.push({ id: d.id, ts: getRecordSortMillis(data), data });
  });
  rows.sort((a, b) => b.ts - a.ts);

  let csv = 'ID,Name,OriginalName,Category,Amount,CostPrice,Price,Status,SellDate,CreatedAt,UpdatedAt,HistoryLogs\n';
  for (const { id, data: item } of rows) {
    csv +=
      [
        csvCell(id),
        csvCell(item.name || ''),
        csvCell(item.originalName || ''),
        csvCell(item.category || ''),
        item.amount || 0,
        item.costPrice || 0,
        item.price || 0,
        csvCell(item.status || ''),
        csvCell(item.sellDate || ''),
        csvCell(formatIsoSafe(item.createdAt)),
        csvCell(formatIsoSafe(item.updatedAt)),
        csvCell(formatHistoryArray(item.history)),
      ].join(',') + '\n';
  }

  const delivered = deliverBackupFile(
    `MobileAnswer_Products_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    rows.length
  );
  await logActivity(actorName, 'Export Backup', `Products CSV (${rows.length} rows)`);
  return delivered;
}

/**
 * 6. Debts CSV (with payments log and history logs)
 */
export async function exportDebtsCsv(actorName: string): Promise<DeliveredBackupFile> {
  const snap = await getDocs(collection(db, 'debts'));
  const rows: Array<{ id: string; ts: number; data: Record<string, any> }> = [];
  snap.forEach((d) => {
    const data = d.data();
    rows.push({ id: d.id, ts: getRecordSortMillis(data), data });
  });
  rows.sort((a, b) => b.ts - a.ts);

  let csv =
    'ID,DateISO,Customer,Phone,ProductName,Category,Qty,UnitPrice,Total,Cost,Paid,Remaining,Status,CreatedBy,Note,PaymentsLog,HistoryLogs\n';
  for (const { id, data: item } of rows) {
    const total = Number(item.total || 0);
    const paid = Number(item.paid || 0);
    const paymentsText = Array.isArray(item.payments)
      ? item.payments
          .map((p: any) => `[${formatLocalReadable(p.date) || p.date || ''} | ${p.by || ''}] ${p.amount || 0} Ks`)
          .join(' || ')
      : '';

    csv +=
      [
        csvCell(id),
        csvCell(formatIsoSafe(item.date || item.createdAt)),
        csvCell(item.customer || ''),
        csvCell(item.phone || ''),
        csvCell(item.productName || ''),
        csvCell(item.category || ''),
        item.qty || 1,
        item.unitPrice || 0,
        total,
        item.cost || 0,
        paid,
        Math.max(0, total - paid),
        csvCell(item.status || ''),
        csvCell(item.createdBy || ''),
        csvCell(item.note || ''),
        csvCell(paymentsText),
        csvCell(formatHistoryArray(item.history)),
      ].join(',') + '\n';
  }

  const delivered = deliverBackupFile(
    `MobileAnswer_Debts_${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
    'text/csv;charset=utf-8;',
    rows.length
  );
  await logActivity(actorName, 'Export Backup', `Debts CSV (${rows.length} rows)`);
  return delivered;
}

/**
 * Recursively serialize Firestore values (preserving Timestamps losslessly for JSON restore)
 */
function serializeFirestoreValue(val: any): any {
  if (val === null || val === undefined) return val;
  if (typeof val.toDate === 'function') {
    const d = val.toDate();
    return { __fsType: 'timestamp', iso: isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString() };
  }
  if (val instanceof Date) {
    return { __fsType: 'timestamp', iso: isNaN(val.getTime()) ? new Date().toISOString() : val.toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeFirestoreValue);
  }
  if (typeof val === 'object') {
    if (typeof val.seconds === 'number' && typeof val.nanoseconds === 'number' && Object.keys(val).length <= 2) {
      return { __fsType: 'timestamp', iso: new Date(val.seconds * 1000).toISOString() };
    }
    const out: Record<string, any> = {};
    for (const k of Object.keys(val)) {
      out[k] = serializeFirestoreValue(val[k]);
    }
    return out;
  }
  return val;
}

function deserializeFirestoreValue(val: any): any {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeFirestoreValue);
  }
  if (typeof val === 'object') {
    if (val.__fsType === 'timestamp' && typeof val.iso === 'string') {
      const d = new Date(val.iso);
      return isNaN(d.getTime()) ? new Date() : d;
    }
    const out: Record<string, any> = {};
    for (const k of Object.keys(val)) {
      out[k] = deserializeFirestoreValue(val[k]);
    }
    return out;
  }
  return val;
}

/**
 * 7. Full System Lossless JSON Snapshot Backup (All collections + all history logs)
 */
export async function exportFullJsonBackup(actorName: string): Promise<DeliveredBackupFile> {
  const keys: BackupCollectionKey[] = [
    'transactions',
    'repairs',
    'products',
    'debts',
    'activity_logs',
    'app_settings',
  ];

  const snaps = await Promise.all(keys.map((k) => getDocs(collection(db, k))));

  const collectionsData = {} as FullBackupPayload['collections'];
  const counts = {} as FullBackupPayload['counts'];
  let totalRecords = 0;

  keys.forEach((key, idx) => {
    const list: Array<{ id: string; data: Record<string, any> }> = [];
    snaps[idx].forEach((d) => {
      list.push({ id: d.id, data: serializeFirestoreValue(d.data()) });
    });
    collectionsData[key] = list;
    counts[key] = list.length;
    totalRecords += list.length;
  });

  const payload: FullBackupPayload = {
    version: 2,
    appName: 'Mobile ANSWER Pro',
    exportedAt: new Date().toISOString(),
    exportedBy: actorName,
    counts,
    collections: collectionsData,
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const delivered = deliverBackupFile(
    `MobileAnswer_FullBackup_${stamp}.json`,
    jsonStr,
    'application/json;charset=utf-8;',
    totalRecords
  );

  await logActivity(
    actorName,
    'Export Full JSON Backup',
    `Total ${totalRecords} records (Tx:${counts.transactions}, Rep:${counts.repairs}, Prod:${counts.products}, Debt:${counts.debts}, Logs:${counts.activity_logs})`
  );

  return delivered;
}

export function validateBackupJson(rawText: string): FullBackupPayload {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('JSON ဖိုင်ပုံစံ မှားယွင်းနေပါသည် (Invalid JSON)');
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.collections || typeof parsed.collections !== 'object') {
    throw new Error('Mobile ANSWER Pro Backup ဖိုင်အမှန် မဟုတ်ပါ');
  }
  return parsed as FullBackupPayload;
}

/**
 * 8. Safe Chunked JSON Restore (merge mode, max 400 writes per Firestore batch)
 */
export async function restoreFromJsonBackup(
  payload: FullBackupPayload,
  selectedCollections: BackupCollectionKey[],
  actorName: string
): Promise<number> {
  const BATCH_LIMIT = 400;
  let restoredCount = 0;

  let batch = writeBatch(db);
  let opsInBatch = 0;

  for (const colKey of selectedCollections) {
    const items = payload.collections[colKey];
    if (!Array.isArray(items)) continue;

    for (const item of items) {
      if (!item?.id || !item?.data) continue;
      const docRef = doc(db, colKey, item.id);
      const cleanData = deserializeFirestoreValue(item.data);
      batch.set(docRef, cleanData, { merge: true });
      opsInBatch++;
      restoredCount++;

      if (opsInBatch >= BATCH_LIMIT) {
        await batch.commit();
        batch = writeBatch(db);
        opsInBatch = 0;
      }
    }
  }

  if (opsInBatch > 0) {
    await batch.commit();
  }

  if (restoredCount > 0) {
    await logActivity(
      actorName,
      'Restore JSON Backup',
      `${restoredCount} records restored (${selectedCollections.join(', ')})`
    );
  }

  return restoredCount;
}

export interface AiAuditRangeOptions {
  preset: 'today' | '7d' | 'this_month' | 'all' | 'custom';
  startDate?: string;
  endDate?: string;
  includePrompt?: boolean;
}

/**
 * 9. AI-Ready Audit & Reconciliation Markdown Pack
 * Token-efficient, pre-reconciled summary + anomaly highlights + chronological logs for ChatGPT/Gemini/Claude
 */
export async function exportAiAuditPackage(
  actorName: string,
  options: AiAuditRangeOptions
): Promise<DeliveredBackupFile> {
  const [txSnap, repSnap, prodSnap, debtSnap, logSnap] = await Promise.all([
    getDocs(collection(db, 'transactions')),
    getDocs(collection(db, 'repairs')),
    getDocs(collection(db, 'products')),
    getDocs(collection(db, 'debts')),
    getDocs(collection(db, 'activity_logs')),
  ]);

  const now = new Date();
  let startMs: number | null = null;
  let endMs: number | null = null;
  let rangeLabel = 'All Time (မှတ်တမ်းအားလုံး)';

  if (options.preset === 'today') {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    startMs = s.getTime();
    endMs = e.getTime();
    rangeLabel = `Today (${now.toISOString().slice(0, 10)})`;
  } else if (options.preset === '7d') {
    const s = new Date(now.getTime() - 6 * 86400000);
    s.setHours(0, 0, 0, 0);
    startMs = s.getTime();
    endMs = now.getTime();
    rangeLabel = `Last 7 Days (${s.toISOString().slice(0, 10)} ~ ${now.toISOString().slice(0, 10)})`;
  } else if (options.preset === 'this_month') {
    const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    startMs = s.getTime();
    endMs = e.getTime();
    rangeLabel = `This Month (${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')})`;
  } else if (options.preset === 'custom' && options.startDate && options.endDate) {
    startMs = new Date(`${options.startDate}T00:00:00`).getTime();
    endMs = new Date(`${options.endDate}T23:59:59.999`).getTime();
    rangeLabel = `${options.startDate} ~ ${options.endDate}`;
  }

  const inRange = (ms: number): boolean => {
    if (startMs === null || endMs === null) return true;
    if (!ms) return false;
    return ms >= startMs && ms <= endMs;
  };

  const mdSafe = (v: any): string =>
    String(v ?? '')
      .replace(/\|/g, '/')
      .replace(/\r?\n/g, ' ')
      .trim();

  const fmtNum = (n: any): string => (Number(n) || 0).toLocaleString();

  // Parse collections
  const allProducts: Array<{ id: string; data: Record<string, any> }> = [];
  prodSnap.forEach((d) => allProducts.push({ id: d.id, data: d.data() }));

  const txRows: Array<{ id: string; ms: number; data: Record<string, any> }> = [];
  txSnap.forEach((d) => {
    const data = d.data();
    const ms =
      resolveFlexibleTimestamp(data.date || data.exactDate)?.getTime() ||
      getRecordSortMillis(data);
    if (inRange(ms)) txRows.push({ id: d.id, ms, data });
  });
  txRows.sort((a, b) => b.ms - a.ms);

  const repRows: Array<{ id: string; ms: number; data: Record<string, any> }> = [];
  repSnap.forEach((d) => {
    const data = d.data();
    const ms =
      resolveFlexibleTimestamp(data.timestamp || data.date || data.updatedAt)?.getTime() ||
      0;
    if (inRange(ms)) repRows.push({ id: d.id, ms, data });
  });
  repRows.sort((a, b) => b.ms - a.ms);

  const debtRows: Array<{ id: string; ms: number; data: Record<string, any> }> = [];
  debtSnap.forEach((d) => {
    const data = d.data();
    const ms =
      resolveFlexibleTimestamp(data.date || data.createdAt || data.updatedAt)?.getTime() ||
      0;
    // Include if created in range OR still open debt
    if (inRange(ms) || data.status === 'ကျန်ရှိ') {
      debtRows.push({ id: d.id, ms, data });
    }
  });
  debtRows.sort((a, b) => b.ms - a.ms);

  const prodRows: Array<{ id: string; ms: number; data: Record<string, any> }> = [];
  allProducts.forEach(({ id, data }) => {
    const ms =
      resolveFlexibleTimestamp(data.updatedAt || data.sellDate || data.createdAt)?.getTime() ||
      0;
    if (inRange(ms) || data.status !== 'ရောင်းပြီး') {
      prodRows.push({ id, ms, data });
    }
  });
  prodRows.sort((a, b) => b.ms - a.ms);

  const logRows: Array<{ id: string; ms: number; data: Record<string, any> }> = [];
  logSnap.forEach((d) => {
    const data = d.data();
    const ms = resolveFlexibleTimestamp(data.timestamp)?.getTime() || 0;
    if (inRange(ms)) logRows.push({ id: d.id, ms, data });
  });
  logRows.sort((a, b) => b.ms - a.ms);

  // Pre-compute accounting reconciliation (matching ExecutiveDashboard logic)
  let drawerIn = 0;
  let drawerOut = 0;
  let revService = 0;
  let revSales = 0;
  let revOther = 0;
  let cogsStock = 0;
  let cogsRepair = 0;
  let realizedSalesCost = 0;
  let opexOffice = 0;
  let opexHome = 0;
  let opexOther = 0;
  let ownerFundIn = 0;
  let handoverOut = 0;
  let cashDiffNet = 0;
  let personalIn = 0;
  let personalOut = 0;

  const auditFlags: string[] = [];

  for (const { id, data: tx } of txRows) {
    const amt = Number(tx.amount) || 0;
    if (tx.voided) {
      auditFlags.push(
        `- [VOIDED TX] ${formatLocalReadable(tx.date || tx.exactDate)} | ${tx.type} | ${tx.group} | ${tx.name} | ${fmtNum(amt)} Ks (By: ${tx.voidedBy || 'Unknown'})`
      );
      continue;
    }
    if (amt <= 0) {
      auditFlags.push(
        `- [ZERO/NEG TX] ${formatLocalReadable(tx.date || tx.exactDate)} | ${tx.name} | ${fmtNum(amt)} Ks (ID: ${id})`
      );
    }

    if (tx.group === 'Personal') {
      if (tx.type === 'ဝင်ငွေ') personalIn += amt;
      else if (tx.type === 'ထွက်ငွေ') personalOut += amt;
      continue;
    }

    if (tx.type === 'ဝင်ငွေ') {
      drawerIn += amt;
      if (tx.group === 'OwnerFund') {
        ownerFundIn += amt;
      } else if (tx.group === 'CashDiff') {
        cashDiffNet += amt;
        auditFlags.push(
          `- [CASH SURPLUS / CashDiff +] ${formatLocalReadable(tx.date || tx.exactDate)} | +${fmtNum(amt)} Ks | ${tx.name}`
        );
      } else if (tx.group === 'Service') {
        revService += amt;
      } else if (tx.group === 'Sales') {
        revSales += amt;
        if (typeof tx.costAmount === 'number') {
          realizedSalesCost += tx.costAmount;
        } else if (tx.productId) {
          const matched = allProducts.find((p) => p.id === tx.productId);
          if (matched) {
            realizedSalesCost += (Number(matched.data.costPrice) || 0) * (Number(tx.qty) || 1);
          }
        }
      } else {
        revOther += amt;
      }
    } else if (tx.type === 'ထွက်ငွေ') {
      drawerOut += amt;
      if (tx.group === 'Handover') {
        handoverOut += amt;
      } else if (tx.group === 'CashDiff') {
        cashDiffNet -= amt;
        auditFlags.push(
          `- [CASH SHORTAGE / CashDiff -] ${formatLocalReadable(tx.date || tx.exactDate)} | -${fmtNum(amt)} Ks | ${tx.name}`
        );
      } else if (tx.group === 'StockPurchase') {
        cogsStock += amt;
      } else if (tx.group === 'Service') {
        cogsRepair += amt;
      } else if (tx.group === 'Office') {
        opexOffice += amt;
      } else if (tx.group === 'Home') {
        opexHome += amt;
      } else {
        opexOther += amt;
      }
    }
  }

  for (const { data: r } of repRows) {
    if (r.status === 'ပယ်ဖျက် (Void)') {
      auditFlags.push(`- [VOIDED REPAIR] VR:${r.vrno || '-'} | ${r.name || ''} (${r.model || ''}) | Income: ${fmtNum(r.income)} Ks`);
    }
  }
  for (const { data: d } of debtRows) {
    if (d.status === 'void') {
      auditFlags.push(`- [VOIDED DEBT] ${d.customer || ''} | ${d.productName || ''} | Total: ${fmtNum(d.total)} Ks`);
    }
  }
  for (const { data: l } of logRows) {
    const act = (l.action || '').toLowerCase();
    if (act.includes('delete') || act.includes('void') || act.includes('edit') || act.includes('archive') || act.includes('restore')) {
      auditFlags.push(
        `- [AUDIT EVENT] ${formatLocalReadable(l.timestamp)} | ${l.user || 'Unknown'} | ${l.action} -> ${l.details || ''}`
      );
    }
  }

  const totalRevenue = revService + revSales + revOther;
  const totalCogs = cogsStock + cogsRepair;
  const grossProfit = totalRevenue - totalCogs;
  const totalOpex = opexOffice + opexHome + opexOther;
  const netProfit = grossProfit - totalOpex;
  const drawerNet = drawerIn - drawerOut;

  const unsoldProducts = allProducts.filter(
    ({ data: p }) => p.category !== 'ရောင်းပြီး' && p.status !== 'ရောင်းပြီး' && (Number(p.amount) || 0) > 0
  );
  const stockCapital = unsoldProducts.reduce(
    (s, { data: p }) => s + (Number(p.costPrice) || 0) * (Number(p.amount) || 0),
    0
  );
  const openDebts = debtRows.filter(({ data: d }) => d.status === 'ကျန်ရှိ');
  const openDebtBalance = openDebts.reduce(
    (s, { data: d }) => s + Math.max(0, (Number(d.total) || 0) - (Number(d.paid) || 0)),
    0
  );

  const lines: string[] = [];

  if (options.includePrompt !== false) {
    lines.push(`# AI Audit & Accounting Reconciliation Request`);
    lines.push(`> **Role**: သင်သည် Mobile ANSWER Pro (မိုဘိုင်းဖုန်းအရောင်းနှင့် စက်ပြင်ဆိုင်) ၏ Senior Accountant & Auditor ဖြစ်ပါသည်။`);
    lines.push(`> **Task**: အောက်ပါ Backup Data ကို မြန်မာဘာသာဖြင့် အသေးစိတ် စာရင်းပြန်စစ်၍ အနှစ်ချုပ် Report ထုတ်ပေးပါ။`);
    lines.push(`> 1. **စာရင်းကိုက်ညီမှု စစ်ဆေးရန်**: ဝင်ငွေ/ထွက်ငွေ စုစုပေါင်းနှင့် ဆိုင်လက်ကျန်ငွေ (Drawer Net) ကိုက်/မကိုက် ပြန်တွက်စစ်ပေးပါ။`);
    lines.push(`> 2. **Accounting Rules**: \`Handover\` (ဆိုင်မှအပ်ငွေ) နှင့် \`OwnerFund\` (Admin ထည့်ငွေ) သည် ငွေလွှဲသာဖြစ်၍ ဝင်ငွေ/အမြတ်ထဲ မထည့်ရပါ။ \`Personal\` သည် ကိုယ်ပိုင်စာရင်းဖြစ်၍ ဆိုင်စာရင်းနှင့် သီးခြားစစ်ပေးပါ။ \`voided=true\` မှတ်တမ်းများကို ပေါင်းချုပ်ထဲ မထည့်ရပါ။`);
    lines.push(`> 3. **သံသယ/ကွာဟချက် ရှာဖွေရန်**: Void, Delete, Edit မှတ်တမ်းများ၊ CashDiff ကွာခြားငွေများ၊ Repair Cost vs Income အရှုံးပေါ်နေသော VR များ၊ အကြွေးနှင့် Stock လက်ကျန် မကိုက်ညီမှုများရှိပါက ထောက်ပြပေးပါ။`);
    lines.push(`> 4. **Executive Summary**: အရောင်းအမြတ်၊ စက်ပြင်ဝင်ငွေ၊ အသုံးစရိတ်နှင့် အရေးကြီးအကြံပြုချက်များကို အနှစ်ချုပ် ရေးပေးပါ။`);
    lines.push('');
  }

  lines.push(`## 1. Snapshot Metadata & Pre-Computed Summary`);
  lines.push(`- **Period**: ${rangeLabel}`);
  lines.push(`- **Exported At**: ${new Date().toLocaleString('en-GB')} (By: ${actorName})`);
  lines.push(`- **Record Counts in Period**: Tx=${txRows.length}, Repairs=${repRows.length}, Products=${prodRows.length}, Debts=${debtRows.length}, ActivityLogs=${logRows.length}`);
  lines.push('');
  lines.push(`### Financial Reconciliation (Shop Operations, excluding Personal & Voided)`);
  lines.push(`- **Operating Revenue**: ${fmtNum(totalRevenue)} Ks (Service: ${fmtNum(revService)} | Sales: ${fmtNum(revSales)} | Other: ${fmtNum(revOther)})`);
  lines.push(`- **Direct Cost (COGS)**: ${fmtNum(totalCogs)} Ks (StockPurchase: ${fmtNum(cogsStock)} | RepairParts: ${fmtNum(cogsRepair)})`);
  lines.push(`- **Realized Sales Cost / Profit**: Cost ${fmtNum(realizedSalesCost)} Ks -> Sales Gross Profit ${fmtNum(revSales - realizedSalesCost)} Ks`);
  lines.push(`- **Gross Profit (Rev - COGS)**: ${fmtNum(grossProfit)} Ks`);
  lines.push(`- **Operating Expenses (OPEX)**: ${fmtNum(totalOpex)} Ks (Office: ${fmtNum(opexOffice)} | Home: ${fmtNum(opexHome)} | Other: ${fmtNum(opexOther)})`);
  lines.push(`- **Net Operating Profit**: ${fmtNum(netProfit)} Ks`);
  lines.push(`- **Cash Drawer Flow**: In ${fmtNum(drawerIn)} Ks (incl. OwnerFund ${fmtNum(ownerFundIn)}) - Out ${fmtNum(drawerOut)} Ks (incl. Handover ${fmtNum(handoverOut)}) = **Drawer Net ${fmtNum(drawerNet)} Ks** (CashDiff Net: ${fmtNum(cashDiffNet)} Ks)`);
  lines.push(`- **Personal Wallet (Separate)**: In ${fmtNum(personalIn)} Ks | Out ${fmtNum(personalOut)} Ks | Net ${fmtNum(personalIn - personalOut)} Ks`);
  lines.push(`- **Current Assets & Receivables**: Unsold Stock Capital = ${fmtNum(stockCapital)} Ks (${unsoldProducts.length} items) | Open Debts Receivable = ${fmtNum(openDebtBalance)} Ks (${openDebts.length} accounts)`);
  lines.push('');

  lines.push(`## 2. Auto-Flagged Audit Events (Void / Edit / Delete / CashDiff)`);
  if (auditFlags.length === 0) {
    lines.push(`- None detected in this period.`);
  } else {
    lines.push(...auditFlags.slice(0, 200));
    if (auditFlags.length > 200) {
      lines.push(`- ... (${auditFlags.length - 200} more flagged events omitted for brevity)`);
    }
  }
  lines.push('');

  lines.push(`## 3. Transactions Ledger (${txRows.length})`);
  lines.push(`| Date | Type | Group | Name | Qty | Amount | Cost | Voided | Note | History |`);
  lines.push(`|---|---|---|---|---:|---:|---:|---|---|---|`);
  for (const { data: t } of txRows) {
    lines.push(
      `| ${mdSafe(formatLocalReadable(t.date || t.exactDate))} | ${mdSafe(t.type)} | ${mdSafe(t.group)}${t.subGroup ? '/' + mdSafe(t.subGroup) : ''} | ${mdSafe(t.name)} | ${t.qty ?? 1} | ${t.amount || 0} | ${t.costAmount || 0} | ${t.voided ? 'YES(' + mdSafe(t.voidedBy) + ')' : 'No'} | ${mdSafe(t.note)} | ${mdSafe(formatHistoryArray(t.history))} |`
    );
  }
  lines.push('');

  lines.push(`## 4. Repairs Tickets (${repRows.length})`);
  lines.push(`| Date | VR | Customer | Model | Issue | Status | Cost | Income | History |`);
  lines.push(`|---|---|---|---|---|---|---:|---:|---|`);
  for (const { data: r } of repRows) {
    lines.push(
      `| ${mdSafe(r.date || formatLocalReadable(r.timestamp))} | ${mdSafe(r.vrno)} | ${mdSafe(r.name)} | ${mdSafe(r.model)} | ${mdSafe(r.issue)} | ${mdSafe(r.status)} | ${r.cost || 0} | ${r.income || 0} | ${mdSafe(formatHistoryArray(r.history))} |`
    );
  }
  lines.push('');

  lines.push(`## 5. Debts & Collections (${debtRows.length})`);
  lines.push(`| Date | Customer | Product | Qty | Total | Paid | Remaining | Status | History |`);
  lines.push(`|---|---|---|---:|---:|---:|---:|---|---|`);
  for (const { data: d } of debtRows) {
    const total = Number(d.total) || 0;
    const paid = Number(d.paid) || 0;
    lines.push(
      `| ${mdSafe(formatLocalReadable(d.date || d.createdAt))} | ${mdSafe(d.customer)} | ${mdSafe(d.productName)} | ${d.qty || 1} | ${total} | ${paid} | ${Math.max(0, total - paid)} | ${mdSafe(d.status)} | ${mdSafe(formatHistoryArray(d.history))} |`
    );
  }
  lines.push('');

  lines.push(`## 6. Inventory & Sold Items (${prodRows.length})`);
  lines.push(`| Name | Category | Qty | CostPrice | SellPrice | Status | SellDate | History |`);
  lines.push(`|---|---|---:|---:|---:|---|---|---|`);
  for (const { data: p } of prodRows) {
    lines.push(
      `| ${mdSafe(p.name)} | ${mdSafe(p.category)} | ${p.amount || 0} | ${p.costPrice || 0} | ${p.price || 0} | ${mdSafe(p.status)} | ${mdSafe(p.sellDate)} | ${mdSafe(formatHistoryArray(p.history))} |`
    );
  }
  lines.push('');

  lines.push(`## 7. System Activity Logs (${logRows.length})`);
  lines.push(`| Time | User | Action | Details |`);
  lines.push(`|---|---|---|---|`);
  for (const { data: l } of logRows) {
    lines.push(
      `| ${mdSafe(formatLocalReadable(l.timestamp))} | ${mdSafe(l.user)} | ${mdSafe(l.action)} | ${mdSafe(l.details)} |`
    );
  }

  const mdContent = lines.join('\n');
  const totalCount = txRows.length + repRows.length + debtRows.length + prodRows.length + logRows.length;
  const stamp = new Date().toISOString().slice(0, 10);

  const delivered = deliverBackupFile(
    `MobileAnswer_AI_Audit_${options.preset}_${stamp}.md`,
    mdContent,
    'text/markdown;charset=utf-8;',
    totalCount
  );

  await logActivity(
    actorName,
    'Export AI Audit Pack',
    `Range: ${rangeLabel} (${totalCount} records, ${Math.round(mdContent.length / 1024)} KB)`
  );

  return delivered;
}

