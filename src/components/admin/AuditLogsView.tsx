import React, { useState, useEffect } from 'react';
import {
  History,
  Search,
  User,
  Clock,
  Download,
  Calendar,
  Copy,
  CheckCircle2,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { db, collection, onSnapshot, query, orderBy, limit } from '../../lib/firebase';
import { ActivityLogItem } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  exportActivityLogsCsv,
  resolveFlexibleTimestamp,
  DeliveredBackupFile,
} from '../../lib/backupService';

export function AuditLogsView() {
  const { profile } = useAuth();
  const { showToast, runWithLoading } = useToast();

  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [rangeFilter, setRangeFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [logLimit, setLogLimit] = useState<number>(200);
  const [lastExport, setLastExport] = useState<DeliveredBackupFile | null>(null);

  useEffect(() => {
    setIsLoading(true);
    const q = query(
      collection(db, 'activity_logs'),
      orderBy('timestamp', 'desc'),
      limit(logLimit)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ActivityLogItem[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...d.data() } as ActivityLogItem);
        });

        // Client-side safety sort in case some pending writes lack serverTimestamp
        list.sort((a, b) => {
          const ta = resolveFlexibleTimestamp(a.timestamp)?.getTime() || 0;
          const tb = resolveFlexibleTimestamp(b.timestamp)?.getTime() || 0;
          return tb - ta;
        });

        setLogs(list);
        setIsLoading(false);
      },
      (err) => {
        console.error('AuditLogsView snapshot error:', err);
        setIsLoading(false);
        showToast('Activity Logs ရယူရာတွင် အမှားဖြစ်ပွားပါသည်: ' + err.message, 'error');
      }
    );

    return () => unsub();
  }, [logLimit]);

  const users = Array.from(new Set(logs.map((l) => l.user).filter(Boolean)));

  const filteredLogs = logs.filter((log) => {
    if (userFilter !== 'all' && log.user !== userFilter) return false;

    if (rangeFilter !== 'all') {
      const dt = resolveFlexibleTimestamp(log.timestamp);
      if (!dt) return false;
      const now = new Date();
      if (rangeFilter === 'today') {
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        if (dt.getTime() < startToday) return false;
      } else if (rangeFilter === '7d') {
        if (dt.getTime() < now.getTime() - 7 * 86400000) return false;
      } else if (rangeFilter === '30d') {
        if (dt.getTime() < now.getTime() - 30 * 86400000) return false;
      }
    }

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      const matchAction = log.action?.toLowerCase().includes(q);
      const matchDetails = log.details?.toLowerCase().includes(q);
      const matchUser = log.user?.toLowerCase().includes(q);
      if (!matchAction && !matchDetails && !matchUser) return false;
    }
    return true;
  });

  const handleExportLogs = async () => {
    try {
      const delivered = await runWithLoading(
        () => exportActivityLogsCsv(profile?.name || 'Admin'),
        'Activity Logs အားလုံးကို CSV Backup ထုတ်ယူနေပါသည်...'
      );
      setLastExport(delivered);
      showToast(
        `Activity Logs (${delivered.recordCount} ခု) Backup ထုတ်ပြီးပါပြီ`,
        'success'
      );
    } catch (err: any) {
      showToast('Backup ထုတ်မရပါ: ' + err.message, 'error');
    }
  };

  const copyTextSafely = async (text: string, msg: string) => {
    if (typeof window !== 'undefined' && typeof window.AndroidApp?.copyToClipboard === 'function') {
      window.AndroidApp.copyToClipboard(text);
      showToast(msg, 'success');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg, 'success');
    } catch {
      showToast('Clipboard Copy မအောင်မြင်ပါ', 'error');
    }
  };

  const handleCopyLastExport = async () => {
    if (!lastExport) return;
    await copyTextSafely(lastExport.content, 'CSV Data ကို Clipboard ထဲ Copy ကူးပြီးပါပြီ');
  };

  const handleCopyFilteredForAi = async () => {
    if (filteredLogs.length === 0) {
      showToast('Copy ကူးရန် Log မရှိပါ', 'warning');
      return;
    }
    const header = [
      '# Mobile ANSWER Pro — Activity Logs Audit',
      `> အောက်ပါ Activity Logs (${filteredLogs.length} ခု) ကို စစ်ဆေး၍ သံသယဖြစ်ဖွယ် ဖျက်/ပြင်/Void လုပ်ဆောင်ချက်များနှင့် ဝန်ထမ်းအလိုက် လုပ်ဆောင်ချက် အနှစ်ချုပ်ကို မြန်မာဘာသာဖြင့် ပြန်လည်သုံးသပ်ပေးပါ။`,
      '',
      '| Time | User | Action | Details |',
      '|---|---|---|---|',
    ];
    const rows = filteredLogs.map((l) => {
      const dt = resolveFlexibleTimestamp(l.timestamp);
      const t = dt
        ? `${dt.toLocaleDateString('en-GB')} ${dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`
        : '';
      const safe = (s: any) => String(s ?? '').replace(/\|/g, '/').replace(/\r?\n/g, ' ');
      return `| ${safe(t)} | ${safe(l.user)} | ${safe(l.action)} | ${safe(l.details)} |`;
    });
    const text = [...header, ...rows].join('\n');
    await copyTextSafely(
      text,
      `AI အတွက် Log ${filteredLogs.length} ခု Copy ကူးပြီးပါပြီ (AI ထဲ Paste ချနိုင်ပါပြီ)`
    );
  };

  return (
    <div className="space-y-4 animate-in fade-in pb-24 px-3 sm:px-6 max-w-5xl mx-auto pt-4">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <History className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-black text-slate-900 dark:text-white">
              Activity & Audit Logs
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            နောက်ဆုံးလုပ်ဆောင်ချက် {logs.length} ခု (စတော့၊ စက်ပြင်၊ ငွေစာရင်းနှင့် Backup မှတ်တမ်းများ)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCopyFilteredForAi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-violet-600 hover:bg-violet-500 text-white shadow-sm active:scale-95 transition-all"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Copy for AI</span>
          </button>

          <button
            onClick={handleExportLogs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm active:scale-95 transition-all"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Logs CSV Backup</span>
          </button>

          <select
            value={logLimit}
            onChange={(e) => setLogLimit(Number(e.target.value))}
            className="px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 border-none text-slate-700 dark:text-slate-200"
          >
            <option value={200}>နောက်ဆုံး 200 ခု</option>
            <option value={500}>နောက်ဆုံး 500 ခု</option>
            <option value={1000}>နောက်ဆုံး 1000 ခု</option>
          </select>
        </div>
      </div>

      {/* Last Export Copy Fallback Banner for Android WebView */}
      {lastExport && (
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="truncate">
              {lastExport.filename} ({lastExport.recordCount} records)
            </span>
          </div>
          <button
            onClick={handleCopyLastExport}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 font-bold text-[11px]"
          >
            <Copy className="w-3 h-3" />
            <span>Copy CSV</span>
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="relative sm:col-span-6">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="လုပ်ဆောင်ချက် (action) သို့မဟုတ် အသေးစိတ်ဖြင့် ရှာဖွေပါ..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 shadow-xs"
          />
        </div>

        <div className="sm:col-span-3">
          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="w-full px-3 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">အသုံးပြုသူ အားလုံး ({users.length})</option>
            {users.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3 flex items-center gap-1.5">
          <Calendar className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
          <select
            value={rangeFilter}
            onChange={(e) => setRangeFilter(e.target.value as any)}
            className="w-full px-3 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">အချိန်အားလုံး</option>
            <option value="today">ယနေ့ (Today)</option>
            <option value="7d">၇ ရက်အတွင်း</option>
            <option value="30d">၃၀ ရက်အတွင်း</option>
          </select>
        </div>
      </div>

      {/* Log Feed */}
      <div className="space-y-2">
        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            <span>Audit Logs များ ရယူနေပါသည်...</span>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="text-center py-12 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-400 text-xs">
            လုပ်ဆောင်ချက် မှတ်တမ်း မရှိပါ
          </div>
        ) : (
          filteredLogs.map((log) => {
            const dt = resolveFlexibleTimestamp(log.timestamp);
            const timeStr = dt
              ? dt.toLocaleDateString('en-GB') +
                ' ' +
                dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
              : 'အချိန်မသိရပါ';

            return (
              <div
                key={log.id}
                className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {log.action}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/40">
                      <User className="w-2.5 h-2.5" />
                      {log.user || 'Unknown'}
                    </span>
                  </div>
                  {log.details && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 break-all font-mono">
                      {log.details}
                    </p>
                  )}
                </div>

                <div className="text-[11px] text-slate-400 flex items-center gap-1 shrink-0 self-start sm:self-auto">
                  <Clock className="w-3 h-3" />
                  <span>{timeStr}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
