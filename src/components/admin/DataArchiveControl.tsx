import React, { useState, useEffect } from 'react';
import {
  DatabaseBackup,
  Download,
  Trash2,
  Lock,
  AlertTriangle,
  FileSpreadsheet,
  CheckCircle2,
  History,
  FileJson,
  Upload,
  Copy,
  Share2,
  ShieldCheck,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  archiveDeleteByDateRange,
  countArchiveByDateRange,
} from '../../lib/dataService';
import {
  BackupCollectionKey,
  DeliveredBackupFile,
  FullBackupPayload,
  deliverBackupFile,
  exportActivityLogsCsv,
  exportDebtsCsv,
  exportFullJsonBackup,
  exportProductsCsv,
  exportRepairsCsv,
  exportTransactionsCsv,
  exportUnifiedHistoryLogsCsv,
  exportAiAuditPackage,
  restoreFromJsonBackup,
  validateBackupJson,
} from '../../lib/backupService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export function DataArchiveControl() {
  const { profile } = useAuth();
  const { showToast, confirmAction, runWithLoading } = useToast();

  // PIN security protection
  const [pin, setPin] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(false);

  // Export state
  const [isExporting, setIsExporting] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<DeliveredBackupFile | null>(null);

  // AI Audit Pack state
  const [aiPreset, setAiPreset] = useState<'today' | '7d' | 'this_month' | 'all' | 'custom'>('this_month');
  const [aiCustomStart, setAiCustomStart] = useState(
    new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
  );
  const [aiCustomEnd, setAiCustomEnd] = useState(new Date().toISOString().slice(0, 10));
  const [includeAiPrompt, setIncludeAiPrompt] = useState(true);

  // Restore state
  const [restorePayload, setRestorePayload] = useState<FullBackupPayload | null>(null);
  const [restorePasteText, setRestorePasteText] = useState('');
  const [showPasteRestore, setShowPasteRestore] = useState(false);
  const [selectedRestoreCols, setSelectedRestoreCols] = useState<BackupCollectionKey[]>([
    'transactions',
    'repairs',
    'products',
    'debts',
    'activity_logs',
    'app_settings',
  ]);
  const [isRestoring, setIsRestoring] = useState(false);

  // Batch delete state
  const [targetCollection, setTargetCollection] = useState<
    'transactions' | 'repairs' | 'products' | 'debts' | 'activity_logs'
  >('transactions');
  const [startDate, setStartDate] = useState(
    new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [isCounting, setIsCounting] = useState(false);
  const [autoBackupBeforePurge, setAutoBackupBeforePurge] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState('');

  const actorName = profile?.name || 'Admin';

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin === 'admin') {
      setIsUnlocked(true);
      showToast('System Control Unlocked', 'success');
    } else {
      showToast('PIN မမှန်ကန်ပါ (Default: admin)', 'error');
    }
  };

  // Reset preview count whenever purge filters change
  useEffect(() => {
    setPreviewCount(null);
  }, [targetCollection, startDate, endDate]);

  const runExport = async (
    key: string,
    label: string,
    fn: () => Promise<DeliveredBackupFile>
  ) => {
    setIsExporting(key);
    try {
      const delivered = await runWithLoading(fn, `${label} ထုတ်ယူနေပါသည်...`);
      setLastBackup(delivered);
      showToast(
        `${label} (${delivered.recordCount} records) Backup ထုတ်ပြီးပါပြီ`,
        'success'
      );
    } catch (err: any) {
      showToast('Backup ထုတ်မရပါ: ' + err.message, 'error');
    } finally {
      setIsExporting(null);
    }
  };

  const handleCopyLastBackup = async () => {
    if (!lastBackup) return;
    if (typeof window !== 'undefined' && typeof window.AndroidApp?.copyToClipboard === 'function') {
      window.AndroidApp.copyToClipboard(lastBackup.content);
      showToast('Backup Data ကို Clipboard ထဲ Copy ကူးပြီးပါပြီ', 'success');
      return;
    }
    try {
      await navigator.clipboard.writeText(lastBackup.content);
      showToast('Backup Data ကို Clipboard ထဲ Copy ကူးပြီးပါပြီ', 'success');
    } catch {
      showToast('Clipboard Copy မအောင်မြင်ပါ', 'error');
    }
  };

  const handleShareLastBackup = async () => {
    if (!lastBackup) return;
    if (typeof window !== 'undefined' && typeof window.AndroidApp?.shareTextOrFile === 'function') {
      window.AndroidApp.shareTextOrFile(
        lastBackup.content,
        lastBackup.filename,
        lastBackup.mimeType.split(';')[0]
      );
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const file = new File([lastBackup.content], lastBackup.filename, {
          type: lastBackup.mimeType.split(';')[0],
        });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: lastBackup.filename,
            files: [file],
          });
          return;
        }
        await navigator.share({
          title: lastBackup.filename,
          text: lastBackup.content.slice(0, 50000),
        });
        return;
      }
      showToast('Share စနစ် ဤစက်တွင် မပံ့ပိုးပါ (Copy ကိုသုံးပါ)', 'warning');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast('Share မအောင်မြင်ပါ: ' + err.message, 'error');
      }
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = validateBackupJson(text);
      setRestorePayload(parsed);
      showToast('Backup ဖိုင် စစ်ဆေးမှု အောင်မြင်ပါသည်', 'success');
    } catch (err: any) {
      setRestorePayload(null);
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleParsePastedJson = () => {
    try {
      const parsed = validateBackupJson(restorePasteText);
      setRestorePayload(parsed);
      setShowPasteRestore(false);
      showToast('JSON Backup စစ်ဆေးမှု အောင်မြင်ပါသည်', 'success');
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const toggleRestoreCol = (col: BackupCollectionKey) => {
    setSelectedRestoreCols((prev) =>
      prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]
    );
  };

  const handleExecuteRestore = async () => {
    if (!restorePayload || selectedRestoreCols.length === 0) return;

    const ok = await confirmAction({
      title: 'Backup ပြန်လည်ထည့်သွင်းရန် အတည်ပြုချက်',
      message: `ရွေးချယ်ထားသော စာရင်း (${selectedRestoreCols.length} မျိုး) ကို Database ထဲသို့ Merge Mode ဖြင့် ပြန်လည်ထည့်သွင်းပါမည်။ ဆက်လက်လုပ်ဆောင်မည်လား?`,
      confirmText: 'Restore လုပ်မည်',
      variant: 'info',
    });
    if (!ok) return;

    setIsRestoring(true);
    try {
      const count = await runWithLoading(
        () => restoreFromJsonBackup(restorePayload, selectedRestoreCols, actorName),
        'Backup ဒေတာများကို Online ပြန်လည်ထည့်သွင်းနေပါသည်...'
      );
      showToast(`${count} records ပြန်လည်ထည့်သွင်းပြီးပါပြီ`, 'success');
      setRestorePayload(null);
      setRestorePasteText('');
    } catch (err: any) {
      showToast('Restore မအောင်မြင်ပါ: ' + err.message, 'error');
    } finally {
      setIsRestoring(false);
    }
  };

  const getLocalRange = () => {
    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T23:59:59.999`);
    return { start, end };
  };

  const handlePreviewPurgeCount = async () => {
    const { start, end } = getLocalRange();
    if (start > end) {
      showToast('စတင်ရက်စွဲသည် ပြီးဆုံးရက်စွဲထက် မကြီးရပါ', 'error');
      return;
    }
    setIsCounting(true);
    try {
      const count = await countArchiveByDateRange(targetCollection, start, end);
      setPreviewCount(count);
      showToast(`${targetCollection} ထဲတွင် ကိုက်ညီသောမှတ်တမ်း ${count} ခု တွေ့ရှိပါသည်`, 'info');
    } catch (err: any) {
      showToast('စစ်ဆေး၍ မရပါ: ' + err.message, 'error');
    } finally {
      setIsCounting(false);
    }
  };

  // Batch Archive Deletion
  const handleBatchDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmName !== 'DELETE') {
      showToast('အတည်ပြုရန် "DELETE" ဟု ရိုက်ထည့်ပါ', 'error');
      return;
    }

    const { start, end } = getLocalRange();
    if (start > end) {
      showToast('စတင်ရက်စွဲသည် ပြီးဆုံးရက်စွဲထက် မကြီးရပါ', 'error');
      return;
    }

    const countInfo =
      previewCount !== null ? ` (တွေ့ရှိမှု: ${previewCount} records)` : '';

    const ok = await confirmAction({
      title: '⚠️ ဒေတာအစုလိုက် အပြီးဖျက်သိမ်းရန် အတည်ပြုချက်',
      message: `${startDate} မှ ${endDate} အတွင်းရှိ "${targetCollection}"${countInfo} ဒေတာအားလုံးကို Database မှ အပြီးတိုင် ဖျက်ပစ်ပါမည်။${
        autoBackupBeforePurge ? ' (မဖျက်မီ Full JSON Backup အလိုအလျောက် ထုတ်ပေးပါမည်)' : ''
      }`,
      confirmText: 'အပြီးတိုင် ဖျက်သိမ်းမည်',
      variant: 'danger',
    });
    if (!ok) return;

    setIsDeleting(true);
    try {
      if (autoBackupBeforePurge) {
        const snapshot = await runWithLoading(
          () => exportFullJsonBackup(actorName),
          'မဖျက်မီ Full JSON Backup ကြိုတင်သိမ်းဆည်းနေပါသည်...'
        );
        setLastBackup(snapshot);
      }

      const count = await runWithLoading(
        () => archiveDeleteByDateRange(targetCollection, start, end, actorName),
        `${targetCollection} စာရင်းများ Online ရှင်းလင်းဖျက်သိမ်းနေပါသည်...`
      );
      showToast(`${count} records ဖျက်သိမ်းပြီးပါပြီ`, 'success');
      setConfirmName('');
      setPreviewCount(0);
    } catch (err: any) {
      showToast('ဖျက်သိမ်းမရပါ: ' + err.message, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  if (!isUnlocked) {
    return (
      <div className="max-w-md mx-auto my-12 p-6 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 flex items-center justify-center mx-auto mb-3">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
          System Control & Archive Room
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-5 leading-relaxed">
          History Logs နှင့် ဆိုင်ဒေတာများ Backup ထုတ်ခြင်း၊ Restore လုပ်ခြင်းအတွက် Admin PIN ရိုက်ထည့်ပါ
        </p>

        <form onSubmit={handleUnlock} className="space-y-3">
          <input
            type="password"
            required
            placeholder="Admin PIN (Default: admin)"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-center font-bold text-sm tracking-widest focus:ring-2 focus:ring-rose-500"
          />
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-md shadow-rose-600/30 active:scale-95 transition-all"
          >
            သော့ဖွင့်မည် (Unlock)
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in pb-24 px-3 sm:px-6 max-w-4xl mx-auto pt-4">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <DatabaseBackup className="w-5 h-5" />
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Data Archive & History Backup Control
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            History Logs၊ Excel CSV၊ Full JSON Backup နှင့် Restore စနစ်
          </p>
        </div>

        <button
          onClick={() => {
            setIsUnlocked(false);
            setPin('');
          }}
          className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 shrink-0"
        >
          သော့ပြန်ခတ်မည်
        </button>
      </div>

      {/* Last Backup Delivered Banner (Copy / Share / Re-download for Android WebView) */}
      {lastBackup && (
        <div className="p-4 rounded-3xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold truncate">{lastBackup.filename}</p>
                <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                  {lastBackup.recordCount} records ({Math.max(1, Math.round(lastBackup.content.length / 1024))} KB) •{' '}
                  {lastBackup.method === 'android_bridge'
                    ? 'Android Native Bridge သို့ ပို့ပြီးပါပြီ'
                    : 'အောက်ပါ Copy / Share ခလုတ်ဖြင့် AI ထဲ တိုက်ရိုက်ထည့်နိုင်ပါသည်'}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCopyLastBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 text-xs font-bold active:scale-95"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy for AI</span>
            </button>
            <button
              type="button"
              onClick={handleShareLastBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 text-xs font-bold active:scale-95"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share to AI / App</span>
            </button>
            <button
              type="button"
              onClick={() =>
                deliverBackupFile(
                  lastBackup.filename,
                  lastBackup.content,
                  lastBackup.mimeType,
                  lastBackup.recordCount
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold active:scale-95"
            >
              <Download className="w-3.5 h-3.5" />
              <span>ထပ်မံဒေါင်းလုဒ်</span>
            </button>
          </div>
        </div>
      )}

      {/* 0. AI Audit & Reconciliation Pack (Optimized for ChatGPT / Gemini / Claude) */}
      <div className="bg-gradient-to-br from-violet-50 to-indigo-50/80 dark:from-violet-950/30 dark:to-indigo-950/30 p-5 rounded-3xl border border-violet-200 dark:border-violet-800/60 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-black text-sm text-violet-950 dark:text-violet-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <span>AI စာရင်းစစ် & အနှစ်ချုပ် Pack (ChatGPT / Gemini / Claude အတွက်)</span>
            </h3>
            <p className="text-xs text-violet-800/80 dark:text-violet-300/80 mt-1 leading-relaxed">
              ငွေစာရင်းပေါင်းချုပ်၊ Void/Edit သံသယမှတ်တမ်းများ၊ စတော့/စက်ပြင်/အကြွေးနှင့် History Logs အားလုံးကို AI နားလည်လွယ်ပြီး Token သက်သာသော Markdown (.md) + Ready-to-Use Audit Prompt အဖြစ် ထုတ်ပေးပါသည်။
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['today', 'ယနေ့ (Today)'],
              ['7d', '၇ ရက်'],
              ['this_month', 'ဒီလ (This Month)'],
              ['all', 'အားလုံး (All)'],
              ['custom', 'ရက်စွဲရွေးမည်'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAiPreset(key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                aiPreset === key
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 border border-violet-200/70 dark:border-violet-800/50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {aiPreset === 'custom' && (
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="date"
              value={aiCustomStart}
              onChange={(e) => setAiCustomStart(e.target.value)}
              className="px-3 py-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-white dark:bg-slate-900 text-xs font-bold"
            />
            <input
              type="date"
              value={aiCustomEnd}
              onChange={(e) => setAiCustomEnd(e.target.value)}
              className="px-3 py-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-white dark:bg-slate-900 text-xs font-bold"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-violet-900 dark:text-violet-200 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAiPrompt}
              onChange={(e) => setIncludeAiPrompt(e.target.checked)}
            />
            <span>AI စစ်ဆေးခိုင်းမည့် Prompt ပါ ထည့်ပေးမည်</span>
          </label>

          <button
            type="button"
            disabled={isExporting !== null}
            onClick={() =>
              runExport('ai_audit', 'AI Audit & Summary Pack', () =>
                exportAiAuditPackage(actorName, {
                  preset: aiPreset,
                  startDate: aiCustomStart,
                  endDate: aiCustomEnd,
                  includePrompt: includeAiPrompt,
                })
              )
            }
            className="px-4 py-2.5 rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-black shadow-md shadow-violet-600/25 active:scale-95 transition-all inline-flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {isExporting === 'ai_audit'
                ? 'AI Report စုစည်းနေပါသည်...'
                : 'AI Audit Pack ထုတ်မည် (.md)'}
            </span>
          </button>
        </div>
      </div>

      {/* 1. Full System & History Logs Backup */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-indigo-200/80 dark:border-indigo-900/50 shadow-sm space-y-4">
        <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
          <History className="w-4 h-4 text-indigo-500" />
          <span>History Logs & Full System Backup (အပြည့်အစုံ အရန်သိမ်းရန်)</span>
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          System Audit Logs (activity_logs) အပြင် ကတ်တစ်ခုချင်းစီအတွင်းရှိ 🕒 မှတ်တမ်း (history) များအားလုံးကိုပါ CSV သို့မဟုတ် ပြန်ထည့်နိုင်သော JSON ဖိုင်အဖြစ် အပြည့်အစုံ ထုတ်ယူနိုင်ပါသည်။
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            onClick={() =>
              runExport('full_json', 'Full System JSON Backup', () =>
                exportFullJsonBackup(actorName)
              )
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 hover:border-indigo-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-black text-indigo-900 dark:text-indigo-200">
              <span>Full JSON Snapshot</span>
              <FileJson className="w-4 h-4 text-indigo-600" />
            </div>
            <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 mt-1">
              {isExporting === 'full_json'
                ? 'ထုတ်ယူနေပါသည်...'
                : 'စာရင်း ၆ မျိုး + History အားလုံး (Restore ပြန်လုပ်နိုင်)'}
            </p>
          </button>

          <button
            onClick={() =>
              runExport('all_history', 'Unified History Logs CSV', () =>
                exportUnifiedHistoryLogsCsv(actorName)
              )
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 hover:border-blue-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-black text-blue-900 dark:text-blue-200">
              <span>All History Logs</span>
              <History className="w-4 h-4 text-blue-600" />
            </div>
            <p className="text-[11px] text-blue-700/80 dark:text-blue-300/80 mt-1">
              {isExporting === 'all_history'
                ? 'စုစည်းနေပါသည်...'
                : 'Audit Logs + ကတ်တိုင်းရှိ 🕒 မှတ်တမ်းအားလုံး'}
            </p>
          </button>

          <button
            onClick={() =>
              runExport('activity_logs', 'Activity Audit Logs CSV', () =>
                exportActivityLogsCsv(actorName)
              )
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-black text-slate-900 dark:text-white">
              <span>Activity Logs Only</span>
              <Download className="w-4 h-4 text-slate-400 group-hover:text-blue-500" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {isExporting === 'activity_logs'
                ? 'ထုတ်ယူနေပါသည်...'
                : 'အသုံးပြုသူ လုပ်ဆောင်ချက် Log သီးသန့်'}
            </p>
          </button>
        </div>
      </div>

      {/* 2. Per-Collection CSV Export Section */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
          <span>CSV / Excel Backup (ကဏ္ဍအလိုက် + HistoryLogs ပါဝင်သည်)</span>
        </h3>
        <p className="text-xs text-slate-500 leading-relaxed">
          Google Sheets သို့မဟုတ် Microsoft Excel တွင် တိုက်ရိုက်ဖွင့်နိုင်ပြီး စာရင်းတစ်ခုချင်းစီ၏ 🕒 မှတ်တမ်း (HistoryLogs) ပါ တစ်ပါတည်း ပါဝင်ပါသည်။
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <button
            onClick={() =>
              runExport('tx', 'Finance Ledger CSV', () => exportTransactionsCsv(actorName))
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-extrabold text-slate-900 dark:text-white">
              <span>Finance Ledger</span>
              <Download className="w-4 h-4 text-slate-400 group-hover:text-emerald-500" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {isExporting === 'tx' ? 'ထုတ်ယူနေပါသည်...' : 'ဝင်/ထွက်ငွေ + History'}
            </p>
          </button>

          <button
            onClick={() =>
              runExport('rep', 'Repairs Record CSV', () => exportRepairsCsv(actorName))
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-extrabold text-slate-900 dark:text-white">
              <span>Repairs Record</span>
              <Download className="w-4 h-4 text-slate-400 group-hover:text-emerald-500" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {isExporting === 'rep' ? 'ထုတ်ယူနေပါသည်...' : 'စက်ပြင်မှတ်တမ်း + History'}
            </p>
          </button>

          <button
            onClick={() =>
              runExport('prod', 'Inventory & Sold CSV', () => exportProductsCsv(actorName))
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-extrabold text-slate-900 dark:text-white">
              <span>Inventory & Sold</span>
              <Download className="w-4 h-4 text-slate-400 group-hover:text-emerald-500" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {isExporting === 'prod' ? 'ထုတ်ယူနေပါသည်...' : 'စတော့/အရောင်း + History'}
            </p>
          </button>

          <button
            onClick={() =>
              runExport('debt', 'Debts & Payments CSV', () => exportDebtsCsv(actorName))
            }
            disabled={isExporting !== null}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-all text-left group"
          >
            <div className="flex items-center justify-between text-xs font-extrabold text-slate-900 dark:text-white">
              <span>Debts & Payments</span>
              <Download className="w-4 h-4 text-slate-400 group-hover:text-emerald-500" />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {isExporting === 'debt' ? 'ထုတ်ယူနေပါသည်...' : 'အကြွေး/ပေးချေမှု + History'}
            </p>
          </button>
        </div>
      </div>

      {/* 3. JSON Restore Section */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-500" />
            <span>JSON Backup မှ ပြန်လည်ထည့်သွင်းရန် (Restore)</span>
          </h3>
          <button
            type="button"
            onClick={() => setShowPasteRestore((v) => !v)}
            className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline"
          >
            {showPasteRestore ? 'Paste ပိတ်မည်' : 'JSON စာသား Paste ထည့်မည်'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-bold cursor-pointer hover:bg-sky-100 transition-colors">
            <Upload className="w-4 h-4" />
            <span>JSON Backup ဖိုင် ရွေးမည်</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleSelectBackupFile}
              className="hidden"
            />
          </label>
          <span className="text-[11px] text-slate-500">
            (Full JSON Snapshot ဖိုင်ကို Merge စနစ်ဖြင့် ဘေးကင်းစွာ ပြန်ထည့်ပေးပါသည်)
          </span>
        </div>

        {showPasteRestore && (
          <div className="space-y-2">
            <textarea
              rows={4}
              value={restorePasteText}
              onChange={(e) => setRestorePasteText(e.target.value)}
              placeholder="Copy ကူးထားသော JSON Backup စာသားကို ဤနေရာတွင် Paste လုပ်ပါ..."
              className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
            />
            <button
              type="button"
              onClick={handleParsePastedJson}
              className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold"
            >
              JSON စစ်ဆေးမည်
            </button>
          </div>
        )}

        {restorePayload && (
          <div className="p-4 rounded-2xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800 space-y-3">
            <div className="text-xs text-slate-700 dark:text-slate-200 space-y-0.5">
              <p className="font-extrabold">
                Backup Date: {new Date(restorePayload.exportedAt).toLocaleString()} (By:{' '}
                {restorePayload.exportedBy || 'Admin'})
              </p>
              <p className="text-[11px] text-slate-500">ပြန်ထည့်လိုသော စာရင်းများကို ရွေးချယ်ပါ:</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  ['transactions', 'Transactions'],
                  ['repairs', 'Repairs'],
                  ['products', 'Products'],
                  ['debts', 'Debts'],
                  ['activity_logs', 'Activity Logs'],
                  ['app_settings', 'Settings'],
                ] as Array<[BackupCollectionKey, string]>
              ).map(([key, label]) => {
                const count = restorePayload.collections[key]?.length || 0;
                const checked = selectedRestoreCols.includes(key);
                return (
                  <label
                    key={key}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                      checked
                        ? 'bg-white dark:bg-slate-800 border-sky-500 text-sky-700 dark:text-sky-300'
                        : 'bg-slate-100/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRestoreCol(key)}
                      />
                      <span>{label}</span>
                    </span>
                    <span className="text-[11px]">{count}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={isRestoring || selectedRestoreCols.length === 0}
                onClick={handleExecuteRestore}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-xs"
              >
                {isRestoring ? 'Restore လုပ်နေပါသည်...' : 'ရွေးထားသည်များ Restore လုပ်မည်'}
              </button>
              <button
                type="button"
                onClick={() => setRestorePayload(null)}
                className="px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 text-xs font-bold"
              >
                ပယ်ဖျက်မည်
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Date Range Batch Archive & Purge */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-rose-200 dark:border-rose-900/40 shadow-sm space-y-4">
        <div className="flex items-center gap-2 text-rose-600">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <h3 className="font-extrabold text-sm text-rose-600 dark:text-rose-400">
            ရက်စွဲအလိုက် စာရင်းရှင်းလင်း ဖျက်သိမ်းခြင်း (Permanent Archive Purge)
          </h3>
        </div>
        <p className="text-xs text-slate-500 leading-relaxed">
          ရွေးချယ်ထားသော ရက်စွဲအပိုင်းအခြားအတွင်းရှိ ဒေတာများကို Database မှ ဖျက်ပစ်ပါမည်။ အောက်ပါ Preview ခလုတ်ဖြင့် ဖျက်မည့်အရေအတွက်ကို အရင်စစ်ဆေးနိုင်ပါသည်။
        </p>

        <form onSubmit={handleBatchDelete} className="space-y-3 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                ဖျက်မည့် စာရင်း (Collection)
              </label>
              <select
                value={targetCollection}
                onChange={(e: any) => setTargetCollection(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold focus:ring-2 focus:ring-rose-500"
              >
                <option value="transactions">ဝင်/ထွက်ငွေစာရင်း (Transactions)</option>
                <option value="repairs">စက်ပြင်မှတ်တမ်း (Repairs)</option>
                <option value="products">စတော့နှင့်အရောင်းစာရင်း (Products)</option>
                <option value="debts">အကြွေးစာရင်း (Debts)</option>
                <option value="activity_logs">လုပ်ဆောင်ချက်မှတ်တမ်း (Activity Logs)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                စတင်ရက်စွဲ (From)
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                ပြီးဆုံးရက်စွဲ (To)
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:ring-2 focus:ring-rose-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackupBeforePurge}
                onChange={(e) => setAutoBackupBeforePurge(e.target.checked)}
              />
              <span>မဖျက်မီ Full JSON Backup အလိုအလျောက် ထုတ်ထားမည်</span>
            </label>

            <button
              type="button"
              onClick={handlePreviewPurgeCount}
              disabled={isCounting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 text-xs font-bold"
            >
              <Search className="w-3.5 h-3.5" />
              <span>
                {isCounting
                  ? 'စစ်ဆေးနေသည်...'
                  : previewCount !== null
                  ? `ကိုက်ညီမှု: ${previewCount} records`
                  : 'ဖျက်မည့်အရေအတွက် စစ်ဆေးမည်'}
              </span>
            </button>
          </div>

          <div className="p-3 bg-rose-50 dark:bg-rose-950/20 rounded-2xl border border-rose-200/60 dark:border-rose-900/40">
            <label className="text-xs font-bold text-rose-700 dark:text-rose-300 block mb-1">
              အတည်ပြုရန် <strong>"DELETE"</strong> ဟု ရိုက်ထည့်ပါ
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="DELETE"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs font-bold text-rose-600 focus:ring-2 focus:ring-rose-500"
              />
              <button
                type="submit"
                disabled={isDeleting || confirmName !== 'DELETE'}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-bold text-xs shadow-md shadow-rose-600/30 active:scale-95 transition-all flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>{isDeleting ? 'ဖျက်နေပါသည်...' : 'စာရင်းရှင်းမည်'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
