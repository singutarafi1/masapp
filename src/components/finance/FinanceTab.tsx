import React, { useState, useEffect, useMemo } from 'react';
import {
  Wallet,
  Plus,
  Minus,
  TrendingUp,
  TrendingDown,
  Scale,
  Briefcase,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  Edit2,
  Trash2,
  X,
  AlertCircle,
  CheckCircle2,
  Calendar,
  Layers,
  History,
  Clock,
} from 'lucide-react';
import { db, collection, query, where, onSnapshot } from '../../lib/firebase';
import { TransactionItem, DayFinanceSummary, TransactionType, TransactionGroup } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  formatCurrency,
  formatDetailedTime,
  getLocalDateString,
  parseAnyDate,
} from '../../lib/dateUtils';
import {
  adminMasterDeleteTransaction,
  adminMasterEditTransaction,
  createTransferPair,
} from '../../lib/dataService';
import { addDoc, serverTimestamp } from '../../lib/firebase';
import { useBackHandler } from '../../lib/backNavigation';

export function FinanceTab() {
  const { profile, isAdmin } = useAuth();
  const { showToast, confirmAction, runWithLoading } = useToast();

  const [selectedMonth, setSelectedMonth] = useState(() => getLocalDateString().slice(0, 7));
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Active Day Drawer/View
  const [activeDayDate, setActiveDayDate] = useState<string | null>(null);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Record<string, boolean>>({});

  // Modals
  const [showAddTxModal, setShowAddTxModal] = useState(false);
  const [addTxType, setAddTxType] = useState<TransactionType>('ဝင်ငွေ');
  const [showEditTxModal, setShowEditTxModal] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);

  // Balance Check / Daily Settlement Modal
  const [showSettlementModal, setShowSettlementModal] = useState(false);
  const [physicalCashInput, setPhysicalCashInput] = useState('');
  const [settlementMode, setSettlementMode] = useState<'day' | 'till'>('day');

  // Owner Fund Modal (Admin only)
  const [showOwnerFundModal, setShowOwnerFundModal] = useState(false);
  const [ownerFundAmt, setOwnerFundAmt] = useState('');
  const [ownerFundNote, setOwnerFundNote] = useState('');

  // Step-by-step Hardware Back Key integration for Sketchware WebView
  useBackHandler(activeDayDate !== null, () => setActiveDayDate(null));
  useBackHandler(showAddTxModal, () => setShowAddTxModal(false));
  useBackHandler(showEditTxModal, () => setShowEditTxModal(false));
  useBackHandler(showSettlementModal, () => setShowSettlementModal(false));
  useBackHandler(showOwnerFundModal, () => setShowOwnerFundModal(false));

  // Transaction Form state
  const [txFormData, setTxFormData] = useState({
    name: '',
    amount: '',
    group: 'Service' as TransactionGroup,
    date: getLocalDateString(),
  });

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Subscribe to shop transactions with robust date parsing
  useEffect(() => {
    if (!selectedMonth) return;
    setLoading(true);

    const unsub = onSnapshot(
      collection(db, 'transactions'),
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() } as TransactionItem))
          .filter((d) => {
            if (d.group === 'Personal') return false; // Exclude admin's private personal records
            // Robust month matching using parseAnyDate
            const dateObj = parseAnyDate(d.date || d.exactDate);
            const mStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
            return mStr === selectedMonth;
          });
        setTransactions(list);
        setLoading(false);
      },
      (error) => {
        console.error('Error fetching transactions:', error);
        setLoading(false);
      }
    );

    return () => unsub();
  }, [selectedMonth]);

  // Group by local date string (YYYY-MM-DD)
  const groupedDays = useMemo(() => {
    const days: Record<string, DayFinanceSummary> = {};

    transactions.forEach((tx) => {
      const d = parseAnyDate(tx.date || tx.exactDate);
      const dStr = !isNaN(d.getTime()) ? d.toLocaleDateString('en-CA') : 'Unknown';

      if (!days[dStr]) {
        days[dStr] = { inc: 0, exp: 0, xOut: 0, xIn: 0, logs: [] };
      }

      const dayObj = days[dStr];
      const amt = Number(tx.amount) || 0;

      if (!tx.voided) {
        if (tx.group === 'Handover') {
          dayObj.xOut += amt; // Handed over to admin
        } else if (tx.group === 'OwnerFund') {
          dayObj.xIn += amt; // Injected from admin
        } else if (tx.type === 'ဝင်ငွေ') {
          dayObj.inc += amt;
        } else {
          dayObj.exp += amt;
        }
      }

      dayObj.logs.push(tx);
    });

    return days;
  }, [transactions]);

  // Overall Monthly Stats
  const monthStats = useMemo(() => {
    let totalInc = 0;
    let totalExp = 0;
    let totalXOut = 0;
    let totalXIn = 0;

    Object.values(groupedDays).forEach((day) => {
      totalInc += day.inc;
      totalExp += day.exp;
      totalXOut += day.xOut;
      totalXIn += day.xIn;
    });

    const netProfit = totalInc - totalExp;
    const currentTillBalance = netProfit - totalXOut + totalXIn;

    return { totalInc, totalExp, netProfit, currentTillBalance };
  }, [groupedDays]);

  const sortedDates = useMemo(() => {
    return Object.keys(groupedDays).sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
  }, [groupedDays]);

  // Open Add Transaction modal
  const handleOpenAddTx = (type: TransactionType, dateStr?: string) => {
    setAddTxType(type);
    setTxFormData({
      name: '',
      amount: '',
      group: type === 'ဝင်ငွေ' ? 'Service' : 'Office',
      date: dateStr || activeDayDate || getLocalDateString(),
    });
    setShowAddTxModal(true);
  };

  // Submit Add Transaction
  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(txFormData.amount);
    if (!txFormData.name.trim() || amt <= 0) {
      showToast('အကြောင်းအရာနှင့် ငွေပမာဏ မှန်ကန်စွာ ဖြည့်ပါ', 'warning');
      return;
    }

    const ok = await confirmAction({
      title: `${addTxType} စာရင်းအသစ် သွင်းမည်လား?`,
      message: `${txFormData.name.trim()} (${txFormData.group})\nပမာဏ: ${formatCurrency(amt)} — ရက်စွဲ: ${txFormData.date}`,
      confirmText: 'စာရင်းသိမ်းမည်',
      variant: addTxType === 'ဝင်ငွေ' ? 'success' : 'warning',
    });
    if (!ok) return;

    setIsSubmitting(true);
    try {
      const parts = txFormData.date.split('-').map(Number);
      const txDate = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);

      await runWithLoading(
        () =>
          addDoc(collection(db, 'transactions'), {
            type: addTxType,
            group: txFormData.group,
            name: txFormData.name.trim(),
            amount: amt,
            date: txDate,
            exactDate: serverTimestamp(),
            history: [{ msg: 'ငွေစာရင်း အသစ်သွင်းသည်', by: profile?.name || 'Staff', time: new Date().toISOString() }],
          }),
        `${addTxType} စာရင်း Online သိမ်းဆည်းနေပါသည်...`
      );

      showToast(`${addTxType} စာရင်းသွင်းပြီးပါပြီ`);
      setShowAddTxModal(false);
    } catch (err: any) {
      showToast(err.message || 'သိမ်းဆည်းရာတွင် အမှားဖြစ်ပွားပါသည်', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Edit Transaction modal (Admin Master)
  const handleOpenEditTx = (tx: TransactionItem) => {
    setEditingTx(tx);
    const d = tx.date?.toDate ? tx.date.toDate() : new Date(tx.date || 0);
    setTxFormData({
      name: tx.name,
      amount: String(tx.amount),
      group: tx.group,
      date: !isNaN(d.getTime()) ? d.toLocaleDateString('en-CA') : getLocalDateString(),
    });
    setShowEditTxModal(true);
  };

  // Save Edit Transaction
  const handleSaveEditTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;
    const amt = Number(txFormData.amount);
    if (!txFormData.name.trim() || amt <= 0) {
      showToast('အချက်အလက် မှန်ကန်စွာ ဖြည့်ပါ', 'warning');
      return;
    }

    const ok = await confirmAction({
      title: 'ငွေစာရင်း ပြင်ဆင်ချက် သိမ်းမည်လား?',
      message: `"${txFormData.name.trim()}" ကို ${formatCurrency(amt)} သို့ ပြင်ဆင်သိမ်းဆည်းပါမည်။${
        editingTx.repairId
          ? '\n(ချိတ်ဆက်ထားသော စက်ပြင်မှတ်တမ်းကိုပါ အလိုအလျောက် Sync လုပ်ပေးပါမည်)'
          : editingTx.transferId
          ? '\n(ဆိုင်အံဆွဲနှင့် Personal Wallet နှစ်ဖက်စလုံး တစ်ပြိုင်နက် ပြင်ဆင်ပေးပါမည်)'
          : ''
      }`,
      confirmText: 'ပြင်ဆင်ချက်သိမ်းမည်',
      variant: 'info',
    });
    if (!ok) return;

    setIsSubmitting(true);
    try {
      const parts = txFormData.date.split('-').map(Number);
      const txDate = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);

      await runWithLoading(
        () =>
          adminMasterEditTransaction(
            editingTx.id,
            {
              name: txFormData.name.trim(),
              amount: amt,
              type: editingTx.type,
              group: txFormData.group,
              date: txDate,
            },
            profile?.name || 'Admin'
          ),
        'ငွေစာရင်း ပြင်ဆင်ချက် Online Sync လုပ်နေပါသည်...'
      );

      showToast('ငွေစာရင်း ပြင်ဆင်ပြီးပါပြီ');
      setShowEditTxModal(false);
    } catch (err: any) {
      showToast(err.message || 'ပြင်ဆင်ရာတွင် အမှားဖြစ်ပွားပါသည်', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Transaction (Admin Master with Bidirectional Sync)
  const handleDeleteTx = async (tx: TransactionItem) => {
    const qtyToRestore = Math.max(1, Number((tx as any).qty) || 1);
    let warning = `ဤငွေစာရင်း (${tx.name} - ${formatCurrency(tx.amount)}) ကို အပြီးဖျက်မည်လား?`;
    if (tx.repairId) {
      warning += `\n\n⚠️ သတိပေးချက်: ဤစာရင်းသည် Repair မှ လာခြင်းဖြစ်သဖြင့် Repair ၏ ${
        tx.type === 'ထွက်ငွေ' || tx.isRepairCost ? 'အပိုပစ္စည်းအရင်း' : 'ရငွေ'
      } ကိုပါ 0 ပြန်ဖြစ်စေပါမည်။`;
    } else if (tx.productId) {
      warning += `\n\n⚠️ သတိပေးချက်: ဤစာရင်းသည် အရောင်းမှ လာခြင်းဖြစ်သဖြင့် စတော့ထဲ ${qtyToRestore} ခု ပြန်တိုးပေးပါမည်။`;
    } else if (tx.transferId) {
      warning += '\n\n⚠️ သတိပေးချက်: ဤစာရင်းသည် လွှဲပြောင်းမှုဖြစ်သဖြင့် နှစ်ဖက်စလုံး တစ်ပြိုင်နက် ပျက်ပါမည်။';
    }

    const ok = await confirmAction({
      title: 'ငွေစာရင်း အပြီးဖျက်မည်လား?',
      message: warning,
      confirmText: 'အပြီးဖျက်မည်',
      variant: 'danger',
    });
    if (!ok) return;

    try {
      await runWithLoading(
        () => adminMasterDeleteTransaction(tx, profile?.name || 'Admin'),
        'ငွေစာရင်း ဖျက်သိမ်းပြီး ဆက်စပ်စာရင်းများ ပြန်ညှိနေပါသည်...'
      );
      showToast('ငွေစာရင်း ဖျက်သိမ်းပြီးပါပြီ');
    } catch (err: any) {
      showToast(err.message || 'ဖျက်ရာတွင် အမှားဖြစ်ပွားပါသည်', 'error');
    }
  };

  // Submit Daily Settlement (Balance Check & Handover)
  const handleConfirmDailySettlement = async () => {
    if (!activeDayDate) return;
    const physCash = Math.round(Number(physicalCashInput));
    if (isNaN(physCash) || physCash <= 0) {
      showToast('အပ်နှံမည့် ငွေပမာဏ မှန်ကန်စွာ ဖြည့်ပါ', 'warning');
      return;
    }

    const dayObj = groupedDays[activeDayDate] || { inc: 0, exp: 0, xOut: 0, xIn: 0, logs: [] };
    const daySysBal = dayObj.inc - dayObj.exp - dayObj.xOut + dayObj.xIn;
    const sysBal = settlementMode === 'till' ? monthStats.currentTillBalance : daySysBal;
    const diff = physCash - sysBal;

    let diffText = 'စာရင်းကိုက်ပါသည်';
    if (diff > 0) diffText = `${diff.toLocaleString()} Ks ပိုနေသည်`;
    if (diff < 0) diffText = `${Math.abs(diff).toLocaleString()} Ks လိုနေသည်`;

    const ok = await confirmAction({
      title: '⚖️ Admin ထံ ငွေအပ်နှံမှု အတည်ပြုရန်',
      message: `အပ်နှံငွေ: ${physCash.toLocaleString()} Ks\n(${
        settlementMode === 'till' ? 'အံဆွဲလက်ကျန် စုစုပေါင်းနှင့် စစ်ဆေးချက်' : 'ယနေ့တစ်ရက်စာ စာရင်းနှင့် စစ်ဆေးချက်'
      }: ${diffText})`,
      confirmText: 'Admin ထံ ငွေအပ်မည်',
      variant: diff === 0 ? 'success' : 'warning',
    });
    if (!ok) return;

    setIsSubmitting(true);
    try {
      let extra: any = null;
      if (diff < 0) {
        extra = {
          type: 'ထွက်ငွေ',
          name: 'ငွေလို (Shortage)',
          amount: Math.abs(diff),
          msg: 'Daily Settlement တွင် ငွေလိုနေသဖြင့် Auto ထွက်ငွေမှတ်သည်',
        };
      } else if (diff > 0) {
        extra = {
          type: 'ဝင်ငွေ',
          name: 'ပိုငွေ (Overage)',
          amount: diff,
          msg: 'Daily Settlement တွင် ငွေပိုနေသဖြင့် Auto ဝင်ငွေမှတ်သည်',
        };
      }

      const parts = activeDayDate.split('-').map(Number);
      const dateObj = new Date(parts[0], parts[1] - 1, parts[2], 20, 0, 0);

      await runWithLoading(
        () =>
          createTransferPair(
            'handover',
            physCash,
            diff !== 0 ? `(${diffText})` : '',
            dateObj,
            extra,
            profile?.name || 'Staff'
          ),
        'Admin ထံ ငွေအပ်နှံမှု စာရင်းသွင်းနေပါသည်...'
      );

      showToast('Admin ထံ ငွေအပ်နှံမှု အောင်မြင်ပါသည် ✅');
      setShowSettlementModal(false);
    } catch (err: any) {
      showToast(err.message || 'ငွေအပ်နှံရာတွင် အမှားဖြစ်ပွားပါသည်', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Owner Fund (Inject into Shop Drawer)
  const handleConfirmOwnerFund = async () => {
    if (!activeDayDate) return;
    const amt = Math.round(Number(ownerFundAmt));
    if (isNaN(amt) || amt <= 0) {
      showToast('ထည့်မည့် ငွေပမာဏ ဖြည့်ပါ', 'warning');
      return;
    }

    const ok = await confirmAction({
      title: '💼 ဆိုင်ထဲသို့ ထည့်ငွေ (Owner Fund) သွင်းမည်လား?',
      message: `Admin ပိုက်ဆံအိတ်မှ ဆိုင်အံဆွဲထဲသို့ ${formatCurrency(amt)} ထည့်သွင်းပါမည်။${
        ownerFundNote.trim() ? `\nမှတ်ချက်: ${ownerFundNote.trim()}` : ''
      }`,
      confirmText: 'ဆိုင်ထဲထည့်မည်',
      variant: 'info',
    });
    if (!ok) return;

    setIsSubmitting(true);
    try {
      const parts = activeDayDate.split('-').map(Number);
      const dateObj = new Date(parts[0], parts[1] - 1, parts[2], 20, 0, 0);

      await runWithLoading(
        () =>
          createTransferPair(
            'ownerfund',
            amt,
            ownerFundNote.trim(),
            dateObj,
            null,
            profile?.name || 'Admin'
          ),
        'ဆိုင်ထဲသို့ ထည့်ငွေ Online စာရင်းသွင်းနေပါသည်...'
      );

      showToast('ဆိုင်ထဲသို့ ထည့်ငွေ ထည့်သွင်းပြီးပါပြီ 💼');
      setShowOwnerFundModal(false);
      setOwnerFundAmt('');
      setOwnerFundNote('');
    } catch (err: any) {
      showToast(err.message || 'အမှားဖြစ်ပွားပါသည်', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Today stats for staff daily shift tracking
  const todayDateStr = getLocalDateString();
  const todayDayObj = groupedDays[todayDateStr] || { inc: 0, exp: 0, xOut: 0, xIn: 0, logs: [] };
  const todayNet = todayDayObj.inc - todayDayObj.exp;

  return (
    <div className="pb-28">
      {/* Top Month Selector & Quick Action Buttons */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3.5 py-3 sm:px-6">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="relative flex-1 sm:flex-initial sm:min-w-[170px]">
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl text-xs font-extrabold text-slate-900 dark:text-white outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => handleOpenAddTx('ဝင်ငွေ')}
                className="min-h-[44px] flex items-center gap-1 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold rounded-xl shadow-xs active:scale-95 transition-all whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>ဝင်ငွေ</span>
              </button>
              <button
                onClick={() => handleOpenAddTx('ထွက်ငွေ')}
                className="min-h-[44px] flex items-center gap-1 px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold rounded-xl shadow-xs active:scale-95 transition-all whitespace-nowrap"
              >
                <Minus className="w-4 h-4 shrink-0" />
                <span>ထွက်ငွေ</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Daily Summary Cards */}
      <div className="max-w-5xl mx-auto px-3.5 py-3.5 sm:px-6">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-400">
            <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            <span className="text-xs font-medium">ငွေစာရင်း ဆွဲယူနေပါသည်...</span>
          </div>
        ) : sortedDates.length === 0 ? (
          <div className="text-center py-16 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-8">
            <Wallet className="w-10 h-10 text-slate-400 mx-auto mb-3 opacity-60" />
            <h3 className="font-bold text-sm text-slate-700 dark:text-slate-300">
              ဤလအတွက် ငွေစာရင်း မရှိသေးပါ
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              ဝင်ငွေ သို့မဟုတ် ထွက်ငွေ စာရင်း စတင်ထည့်သွင်းပါ
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {sortedDates.map((date) => {
              const day = groupedDays[date];
              const net = day.inc - day.exp;
              const tillBal = net - day.xOut + day.xIn;
              const isPositive = net >= 0;

              return (
                <div
                  key={date}
                  onClick={() => setActiveDayDate(date)}
                  className="cursor-pointer bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-2xs hover:shadow-md transition-all active:scale-[0.99]"
                >
                  {/* Top Row: Date + Net Profit + Chevron */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-black text-slate-900 dark:text-white tabular-nums">
                        📅 {date}
                      </span>
                      <span className="text-xs font-semibold text-slate-400 whitespace-nowrap">
                        · {day.logs.length} စာရင်း
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-sm sm:text-base font-black tabular-nums whitespace-nowrap ${
                          isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {isPositive ? '+' : ''}{net.toLocaleString()} Ks
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </div>

                  {/* Middle Row: Income & Expense */}
                  <div className="flex items-center gap-3 text-xs mt-1.5 tabular-nums flex-wrap">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold whitespace-nowrap">
                      ဝင်: +{day.inc.toLocaleString()} Ks
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span className="text-rose-600 dark:text-rose-400 font-bold whitespace-nowrap">
                      ထွက်: -{day.exp.toLocaleString()} Ks
                    </span>
                  </div>

                  {/* Bottom Row: Handover / OwnerFund / Till Balance (Each item stays on a single line) */}
                  {(day.xOut > 0 || day.xIn > 0) && (
                    <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {day.xOut > 0 && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold">
                          <span>🌙 အပ်ငွေ:</span>
                          <b className="text-slate-700 dark:text-slate-300">-{day.xOut.toLocaleString()}</b>
                        </span>
                      )}
                      {day.xIn > 0 && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold">
                          <span>💼 ထည့်ငွေ:</span>
                          <b className="text-indigo-600 dark:text-indigo-400">+{day.xIn.toLocaleString()}</b>
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 whitespace-nowrap font-bold text-slate-800 dark:text-slate-200 ml-auto">
                        <span>ဆိုင်လက်ကျန်:</span>
                        <span>{tillBal.toLocaleString()} Ks</span>
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* FULLSCREEN DAY DETAIL VIEW */}
      {activeDayDate && (
        <div className="fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 flex flex-col animate-in slide-in-from-right duration-200 overflow-hidden">
          {/* Header */}
          <div className="sticky top-0 z-10 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between">
            <button
              onClick={() => setActiveDayDate(null)}
              className="flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
              📅 {activeDayDate} စာရင်းချုပ်
            </h3>
            <div className="w-12" />
          </div>

          {/* Body Log Items (Grouped Same-Day Sales & Accordion History) */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 pb-36 max-w-2xl mx-auto w-full">
            {groupedDays[activeDayDate]?.logs.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs">စာရင်းမှတ်တမ်းမရှိပါ</div>
            ) : (() => {
              // Group same-day transactions by name, group and type
              const dayLogs = groupedDays[activeDayDate]?.logs || [];
              const groupMap: Record<string, { key: string; name: string; group: string; type: TransactionType; totalAmt: number; items: TransactionItem[] }> = {};

              dayLogs.forEach((tx) => {
                const key = `${tx.name.trim()}__${tx.group}__${tx.type}`;
                if (!groupMap[key]) {
                  groupMap[key] = {
                    key,
                    name: tx.name.trim(),
                    group: tx.group,
                    type: tx.type,
                    totalAmt: 0,
                    items: [],
                  };
                }
                groupMap[key].totalAmt += Number(tx.amount) || 0;
                groupMap[key].items.push(tx);
              });

              const aggregatedGroups = Object.values(groupMap);

              return aggregatedGroups.map((grp) => {
                const isInc = grp.type === 'ဝင်ငွေ';
                const count = grp.items.length;
                const isExpanded = !!expandedGroupKeys[grp.key];

                return (
                  <div
                    key={grp.key}
                    className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden transition-all"
                  >
                    {/* Main Consolidated Card Header */}
                    <div className="p-3.5 sm:p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                            {grp.group}
                          </span>
                          {count > 1 && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                              × {count} ခု စုစုပေါင်း
                            </span>
                          )}
                        </div>

                        <div className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white mt-1.5 leading-snug">
                          {grp.name} {count > 1 ? `(× ${count} ခု)` : ''}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`text-sm sm:text-base font-black tabular-nums block ${
                            isInc ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {isInc ? '+' : '-'}{formatCurrency(grp.totalAmt)}
                        </span>
                      </div>
                    </div>

                    {/* History Collapsible Button (Option Kh) */}
                    <div className="px-3.5 pb-3 pt-1 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/30">
                      <button
                        onClick={() =>
                          setExpandedGroupKeys((prev) => ({
                            ...prev,
                            [grp.key]: !prev[grp.key],
                          }))
                        }
                        className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        <History className="w-3.5 h-3.5 shrink-0" />
                        <span>မှတ်တမ်း ({count} ခု)</span>
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>

                      {count === 1 && isAdmin && (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleOpenEditTx(grp.items[0])}
                            className="px-2 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950 rounded flex items-center gap-1"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>ပြင်မည်</span>
                          </button>
                          <button
                            onClick={() => handleDeleteTx(grp.items[0])}
                            className="px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950 rounded flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>ဖျက်မည်</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Expanded Detailed Sub-transactions & Audit Log (Option Kh) */}
                    {isExpanded && (
                      <div className="p-3 bg-slate-100/60 dark:bg-slate-950/60 border-t border-slate-200/60 dark:border-slate-800 space-y-2.5 animate-in slide-in-from-top-1 duration-150">
                        {grp.items.map((subTx, idx) => (
                          <div
                            key={subTx.id || idx}
                            className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                                <Clock className="w-3 h-3 text-slate-400" />
                                {formatDetailedTime(subTx.exactDate || subTx.date)}
                              </span>
                              <span className={`font-black ${isInc ? 'text-emerald-600' : 'text-rose-500'}`}>
                                {isInc ? '+' : '-'}{formatCurrency(subTx.amount)}
                              </span>
                            </div>

                            {/* Sub-item Audit History Trail */}
                            {subTx.history && subTx.history.length > 0 && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 p-1.5 rounded-lg space-y-0.5">
                                {subTx.history.map((h: any, hIdx: number) => (
                                  <div key={hIdx} className="truncate">
                                    • <b className="text-slate-700 dark:text-slate-300">{h.by || 'User'}</b>: {h.msg || 'Action'} ({h.time ? new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''})
                                  </div>
                                ))}
                              </div>
                            )}

                            {isAdmin && count > 1 && (
                              <div className="pt-1 flex justify-end gap-2 text-[10px]">
                                <button
                                  onClick={() => handleOpenEditTx(subTx)}
                                  className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline"
                                >
                                  ပြင်မည်
                                </button>
                                <button
                                  onClick={() => handleDeleteTx(subTx)}
                                  className="text-rose-600 dark:text-rose-400 font-bold hover:underline"
                                >
                                  ဖျက်မည်
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>

          {/* Bottom Control Bar of Day Detail */}
          <div className="fixed bottom-0 left-0 right-0 p-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 space-y-2.5 z-20 max-w-2xl mx-auto pb-safe">
            <div className="flex gap-2">
              <button
                onClick={() => handleOpenAddTx('ဝင်ငွေ', activeDayDate)}
                className="flex-1 min-h-[46px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-sm transition-all active:scale-98"
              >
                + ဝင်ငွေ ထည့်ရန်
              </button>
              <button
                onClick={() => handleOpenAddTx('ထွက်ငွေ', activeDayDate)}
                className="flex-1 min-h-[46px] py-2.5 px-4 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-sm transition-all active:scale-98"
              >
                - ထွက်ငွေ ထည့်ရန်
              </button>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => {
                  setPhysicalCashInput('');
                  setShowSettlementModal(true);
                }}
                className="flex-1 min-h-[50px] py-3 px-4 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 transition-all active:scale-98"
              >
                <Scale className="w-4 h-4" />
                <span>⚖️ Balance စစ် / ငွေအပ်</span>
              </button>

              {isAdmin && (
                <button
                  onClick={() => setShowOwnerFundModal(true)}
                  className="min-h-[50px] py-3 px-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all active:scale-98"
                >
                  <Briefcase className="w-4 h-4" />
                  <span>💼 ဆိုင်ထဲထည့်ငွေ</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD / CREATE TRANSACTION */}
      {showAddTxModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <span className={addTxType === 'ဝင်ငွေ' ? 'text-emerald-600' : 'text-rose-600'}>
                  {addTxType === 'ဝင်ငွေ' ? '+ ဝင်ငွေ စာရင်းသွင်းရန်' : '- ထွက်ငွေ စာရင်းသွင်းရန်'}
                </span>
              </h3>
              <button
                onClick={() => setShowAddTxModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTx} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  အမျိုးအစား (Category Group)
                </label>
                <select
                  value={txFormData.group}
                  onChange={(e) =>
                    setTxFormData({ ...txFormData, group: e.target.value as TransactionGroup })
                  }
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white"
                >
                  <option value="Service">Service (ဝန်ဆောင်မှု/ပြင်ဆင်ခ)</option>
                  <option value="Sales">Sales (အရောင်းရငွေ)</option>
                  <option value="StockPurchase">StockPurchase (ပစ္စည်းဝယ်ယူမှု)</option>
                  <option value="Office">Office (ဆိုင်သုံးစရိတ်)</option>
                  <option value="Home">Home (အိမ်သုံးစရိတ်)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  အကြောင်းအရာ *
                </label>
                <input
                  type="text"
                  value={txFormData.name}
                  onChange={(e) => setTxFormData({ ...txFormData, name: e.target.value })}
                  placeholder="ဥပမာ - မုန့်ဖိုး / လျှပ်စစ်မီတာခ"
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ငွေပမာဏ (Ks) *
                  </label>
                  <input
                    type="number"
                    value={txFormData.amount}
                    onChange={(e) => setTxFormData({ ...txFormData, amount: e.target.value })}
                    placeholder="10000"
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ရက်စွဲ *
                  </label>
                  <input
                    type="date"
                    value={txFormData.date}
                    onChange={(e) => setTxFormData({ ...txFormData, date: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddTxModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300"
                >
                  ပယ်ဖျက်
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`flex-1 py-2.5 rounded-xl text-white text-sm font-bold shadow-md disabled:opacity-50 ${
                    addTxType === 'ဝင်ငွေ' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
                  }`}
                >
                  {isSubmitting ? 'သိမ်းနေသည်...' : 'စာရင်းသိမ်းမည်'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EDIT TRANSACTION (ADMIN MASTER ERROR CORRECTION) */}
      {showEditTxModal && editingTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                ငွေစာရင်း ပြင်ဆင်ရန် (Admin Master)
              </h3>
              <button
                onClick={() => setShowEditTxModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditTx} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  အမျိုးအစား (Group)
                </label>
                <select
                  value={txFormData.group}
                  onChange={(e) =>
                    setTxFormData({ ...txFormData, group: e.target.value as TransactionGroup })
                  }
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white"
                >
                  <option value="Service">Service</option>
                  <option value="Sales">Sales</option>
                  <option value="StockPurchase">StockPurchase</option>
                  <option value="Office">Office</option>
                  <option value="Home">Home</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  အကြောင်းအရာ *
                </label>
                <input
                  type="text"
                  value={txFormData.name}
                  onChange={(e) => setTxFormData({ ...txFormData, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ပမာဏ (Ks) *
                  </label>
                  <input
                    type="number"
                    value={txFormData.amount}
                    onChange={(e) => setTxFormData({ ...txFormData, amount: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ရက်စွဲ *
                  </label>
                  <input
                    type="date"
                    value={txFormData.date}
                    onChange={(e) => setTxFormData({ ...txFormData, date: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              {editingTx.repairId && (
                <p className="text-xs text-blue-500 font-medium">
                  💡 ဤစာရင်းကို ပြင်လိုက်ပါက ချိတ်ဆက်ထားသော Repair doc ၏ ရငွေကိုပါ အလိုအလျောက် sync လုပ်ပေးပါမည်။
                </p>
              )}

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowEditTxModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300"
                >
                  ပယ်ဖျက်
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-md disabled:opacity-50"
                >
                  {isSubmitting ? 'သိမ်းနေသည်...' : 'ပြင်ဆင်ချက်သိမ်းမည်'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: DAILY SETTLEMENT (BALANCE CHECK & HANDOVER) */}
      {showSettlementModal && activeDayDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                ⚖️ Balance စစ်ဆေး / ငွေအပ်မည်
              </h3>
              <button
                onClick={() => setShowSettlementModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* System Balance Display with Mode Toggle */}
              {(() => {
                const dayObj = groupedDays[activeDayDate] || { inc: 0, exp: 0, xOut: 0, xIn: 0, logs: [] };
                const daySysBal = dayObj.inc - dayObj.exp - dayObj.xOut + dayObj.xIn;
                const sysBal = settlementMode === 'till' ? monthStats.currentTillBalance : daySysBal;
                const physCash = Number(physicalCashInput);
                const hasInput = physicalCashInput.trim() !== '' && !isNaN(physCash) && physCash > 0;
                const diff = physCash - sysBal;

                return (
                  <>
                    {/* Mode Switcher: Today Only vs Cumulative Drawer Balance */}
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => setSettlementMode('day')}
                        className={`py-2 px-2 rounded-xl transition-all ${
                          settlementMode === 'day'
                            ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        📅 ယနေ့တစ်ရက်စာ
                      </button>
                      <button
                        type="button"
                        onClick={() => setSettlementMode('till')}
                        className={`py-2 px-2 rounded-xl transition-all ${
                          settlementMode === 'till'
                            ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        🗄️ အံဆွဲလက်ကျန် စုစုပေါင်း
                      </button>
                    </div>

                    <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/60 text-center">
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
                        {settlementMode === 'till'
                          ? 'အံဆွဲလက်ကျန် စုစုပေါင်း (Cumulative Drawer Balance)'
                          : `${activeDayDate} တစ်ရက်စာ လက်ကျန် (Today's Balance)`}
                      </span>
                      <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
                        {formatCurrency(sysBal)}
                      </span>
                      {settlementMode === 'day' ? (
                        <span className="text-[11px] text-slate-400 block mt-1">
                          (ဝင် {dayObj.inc.toLocaleString()} − ထွက် {dayObj.exp.toLocaleString()}
                          {dayObj.xOut ? ` − အပ် ${dayObj.xOut.toLocaleString()}` : ''}
                          {dayObj.xIn ? ` + ထည့် ${dayObj.xIn.toLocaleString()}` : ''})
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400 block mt-1">
                          (ယခင်ရက် လက်ကျန်များအပါအဝင် လက်ရှိ အံဆွဲထဲရှိရမည့် စုစုပေါင်းငွေ)
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          လက်ထဲတွင် တကယ်ရှိသောငွေ (Physical Cash Ks) *
                        </label>
                        {sysBal > 0 && (
                          <button
                            type="button"
                            onClick={() => setPhysicalCashInput(String(sysBal))}
                            className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            စာရင်းအတိုင်း ဖြည့်မည် ({sysBal.toLocaleString()})
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        value={physicalCashInput}
                        onChange={(e) => setPhysicalCashInput(e.target.value)}
                        placeholder="0"
                        className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-base font-extrabold text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                        autoFocus
                      />
                    </div>

                    {hasInput && (
                      <div
                        className={`p-3 rounded-xl text-xs font-bold text-center border ${
                          diff === 0
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                            : diff > 0
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-rose-50 text-rose-800 border-rose-300'
                        }`}
                      >
                        {diff === 0 && '✅ စာရင်းကိုက်ပါသည်'}
                        {diff > 0 && `⚠️ စနစ်စာရင်းထက် ${diff.toLocaleString()} Ks ပိုနေပါသည် (ပိုငွေမှတ်ပါမည်)`}
                        {diff < 0 && `⚠️ စနစ်စာရင်းထက် ${Math.abs(diff).toLocaleString()} Ks လိုနေပါသည် (ငွေလိုမှတ်ပါမည်)`}
                      </div>
                    )}

                    <div className="pt-2 flex gap-3">
                      <button
                        type="button"
                        onClick={() => setShowSettlementModal(false)}
                        className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmDailySettlement}
                        disabled={!hasInput || isSubmitting}
                        className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-md disabled:opacity-40"
                      >
                        {isSubmitting ? 'အပ်နှံနေသည်...' : 'Admin ထံ ငွေအပ်မည်'}
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: OWNER FUND (INJECT INTO SHOP DRAWER) */}
      {showOwnerFundModal && activeDayDate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <span>💼 ဆိုင်အတွက်ထုတ်ငွေ (Owner Fund)</span>
              </h3>
              <button
                onClick={() => setShowOwnerFundModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-full"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <p className="text-xs text-slate-500">
                Admin ပိုက်ဆံအိတ်မှ ဆိုင်ထဲသို့ ထည့်ပေးသောငွေ (ဥပမာ - စတော့ဝယ်ရန်) — အမြတ်/အရှုံး မထိခိုက်ပါ။
              </p>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ပမာဏ (Ks) *
                </label>
                <input
                  type="number"
                  value={ownerFundAmt}
                  onChange={(e) => setOwnerFundAmt(e.target.value)}
                  placeholder="50000"
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  မှတ်ချက်
                </label>
                <input
                  type="text"
                  value={ownerFundNote}
                  onChange={(e) => setOwnerFundNote(e.target.value)}
                  placeholder="အားသွင်းကြိုး ဝယ်ရန်"
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowOwnerFundModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300"
                >
                  ပယ်ဖျက်
                </button>
                <button
                  type="button"
                  onClick={handleConfirmOwnerFund}
                  disabled={isSubmitting || !ownerFundAmt}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold shadow-md disabled:opacity-40"
                >
                  {isSubmitting ? 'ထည့်နေသည်...' : 'ဆိုင်ထဲထည့်မည်'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
