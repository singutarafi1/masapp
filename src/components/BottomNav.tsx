import React from 'react';
import { Package, Wrench, Wallet, BookOpen, CreditCard } from 'lucide-react';

import { useSettings } from '../context/SettingsContext';

export type MainTab = 'inventory' | 'repair' | 'finance' | 'wallet' | 'debt';

interface BottomNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  onOpenAi: () => void;
  isAiListening?: boolean;
  isAdmin?: boolean;
}

export function BottomNav({
  activeTab,
  onSelectTab,
  isAdmin = false,
}: BottomNavProps) {
  const { t, themeConfig } = useSettings();

  const navItems: { id: MainTab; label: string; icon: React.ElementType }[] = [
    { id: 'inventory', label: t('စတော့', 'Stock'), icon: Package },
    { id: 'repair', label: t('စက်ပြင်', 'Repair'), icon: Wrench },
    { id: 'finance', label: t('ငွေစာရင်း', 'Finance'), icon: Wallet },
    ...(isAdmin
      ? [{ id: 'wallet' as MainTab, label: t('အိတ်ကပ်', 'Personal'), icon: CreditCard }]
      : []),
    { id: 'debt', label: t('အကြွေး', 'Debts'), icon: BookOpen },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 w-full max-w-full overflow-hidden bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] pb-safe transition-colors">
      <div className={`max-w-md mx-auto grid ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'} h-16 items-center px-1 sm:px-2 w-full`}>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center h-full min-h-[44px] gap-1 transition-all relative ${
                isActive
                  ? `${themeConfig.primaryText} font-extrabold`
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold'
              }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`} />
                {isActive && (
                  <span className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-4 h-1 ${themeConfig.primaryBg} rounded-full`} />
                )}
              </div>
              <span className="text-[11px] tracking-tight whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

