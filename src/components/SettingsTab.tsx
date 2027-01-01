import ProvidersSection from './settings/ProvidersSection';
import BalanceKeysSection from './settings/BalanceKeysSection';
import PricingSection from './settings/PricingSection';
import GeneralSection from './settings/GeneralSection';
import type { ToastKind } from './ToastBanner';

export type SettingsSection = 'providers' | 'balances' | 'pricing' | 'general';

interface SettingsTabProps {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onToast: (text: string, kind?: ToastKind) => void;
}

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'providers', label: '厂商' },
  { id: 'balances', label: '余额 Key' },
  { id: 'pricing', label: '价格表' },
  { id: 'general', label: '通用' },
];

export default function SettingsTab({
  section,
  onSectionChange,
  onToast,
}: SettingsTabProps) {
  return (
    <div className="space-y-2.5 pb-3 animate-fade-in">
      {/* Sub-navigation pills */}
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-surface-well border border-line-subtle p-0.5 text-[10px]">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onSectionChange(s.id)}
            className={`rounded-md py-1 font-medium transition-colors ${
              section === s.id
                ? 'bg-surface-elevated text-ink-primary shadow-sm'
                : 'text-ink-muted hover:text-ink-secondary'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {section === 'providers' && <ProvidersSection onToast={onToast} />}
      {section === 'balances' && <BalanceKeysSection onToast={onToast} />}
      {section === 'pricing' && <PricingSection onToast={onToast} />}
      {section === 'general' && <GeneralSection onToast={onToast} />}
    </div>
  );
}
