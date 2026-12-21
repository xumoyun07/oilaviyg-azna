import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { SUPPORTED_CURRENCIES } from '../../shared/money';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  Locale,
  Member,
  Role,
  ThemePreference,
  TransactionType,
  ViewScope,
} from '../../shared/types';
import {
  Badge,
  Button,
  Card,
  CategoryIcon,
  Input,
  Modal,
  Select,
  Tabs,
  useToast,
} from '../components/ui';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useI18n } from '../i18n/use-i18n';
import { ApiError, createFamilyApi, familyApi } from '../sync/api-client';
import { syncManager, type SyncManager } from '../sync/sync-manager';

export interface FamilyPageProps {
  db?: OilaviyLocalDb;
  sync?: SyncManager;
  familyApiInstance?: ReturnType<typeof createFamilyApi>;
}

const CATEGORY_ICON_OPTIONS = [
  'ShoppingBag',
  'Utensils',
  'Car',
  'Home',
  'HeartPulse',
  'GraduationCap',
  'Shirt',
  'Wifi',
  'Users',
  'Zap',
  'Coffee',
  'Gift',
  'Briefcase',
  'Wallet',
  'PiggyBank',
  'Shield',
  'Plane',
  'Wrench',
  'CreditCard',
  'Tag',
] as const;

const CATEGORY_ICON_LABELS: Record<
  (typeof CATEGORY_ICON_OPTIONS)[number],
  Record<Locale, string>
> = {
  ShoppingBag: { uz: 'Xaridlar', ru: 'Покупки', en: 'Shopping' },
  Utensils: { uz: 'Oziq-ovqat', ru: 'Еда и кафе', en: 'Food & dining' },
  Car: { uz: 'Transport', ru: 'Транспорт', en: 'Transport' },
  Home: { uz: 'Uy-joy', ru: 'Дом', en: 'Home' },
  HeartPulse: { uz: "Sog'liq", ru: 'Здоровье', en: 'Health' },
  GraduationCap: { uz: "Ta'lim", ru: 'Образование', en: 'Education' },
  Shirt: { uz: 'Kiyim', ru: 'Одежда', en: 'Clothing' },
  Wifi: { uz: 'Internet', ru: 'Интернет', en: 'Internet' },
  Users: { uz: 'Oila', ru: 'Семья', en: 'Family' },
  Zap: { uz: 'Kommunal', ru: 'Коммуналка', en: 'Utilities' },
  Coffee: { uz: 'Kofe va dam olish', ru: 'Кофе и отдых', en: 'Coffee & leisure' },
  Gift: { uz: "Sovg'a", ru: 'Подарки', en: 'Gifts' },
  Briefcase: { uz: 'Ish va biznes', ru: 'Работа и бизнес', en: 'Work & business' },
  Wallet: { uz: 'Hamyon', ru: 'Кошелёк', en: 'Wallet' },
  PiggyBank: { uz: "Jamg'arma", ru: 'Накопления', en: 'Savings' },
  Shield: { uz: "Sug'urta", ru: 'Защита', en: 'Protection' },
  Plane: { uz: 'Sayohat', ru: 'Путешествия', en: 'Travel' },
  Wrench: { uz: "Ta'mir", ru: 'Ремонт', en: 'Repair' },
  CreditCard: { uz: 'Karta / kredit', ru: 'Карта / кредит', en: 'Card / loan' },
  Tag: { uz: 'Boshqa', ru: 'Другое', en: 'Other' },
};

const FOREIGN_CURRENCIES: readonly Exclude<CurrencyCode, 'UZS'>[] = [
  'USD',
  'RUB',
  'EUR',
];

function formatRateDisplay(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  const [whole, frac] = String(rate).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return frac ? `${grouped}.${frac}` : grouped;
}

function getErrorMessage(
  err: unknown,
  fallback: string,
  t?: ReturnType<typeof useI18n>['t'],
): string {
  if (err instanceof ApiError) {
    if (t) {
      if (err.status === 409) return t('errors.memberExists');
      if (err.status === 403) return t('errors.forbidden');
      if (err.status === 401) return t('errors.unauthorized');
    }
    return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function FamilyPage({
  db = localDb,
  sync = syncManager,
  familyApiInstance = familyApi,
}: FamilyPageProps): React.ReactElement {
  const {
    user,
    syncSnapshot,
    syncNow,
    logout,
    updateLocalPreferences,
  } = useSession();
  const { theme, setTheme } = useTheme();
  const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
  const { locale, setLocale, t, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  const isOwner = user?.role === 'owner';
  const isAdminOrOwner = user?.role === 'owner' || user?.role === 'admin';
  const familyId = user?.familyId ?? '';

  // Live local Dexie data
  const localMembers = useLiveQuery(
    () =>
      familyId
        ? db.members
            .where('familyId')
            .equals(familyId)
            .filter((m) => m.deletedAt === null && m.isActive)
            .sortBy('createdAt')
        : Promise.resolve([] as Member[]),
    [db, familyId],
    [] as Member[],
  );

  const localCategories = useLiveQuery(
    () =>
      familyId
        ? db.categories
            .where('familyId')
            .equals(familyId)
            .filter((c) => c.deletedAt === null)
            .sortBy('sortOrder')
        : Promise.resolve([] as Category[]),
    [db, familyId],
    [] as Category[],
  );

  const localRates = useLiveQuery(
    () => db.rates.toArray(),
    [db],
    [] as EffectiveRateRow[],
  );

  // Server-refreshed state (falls back seamlessly to Dexie when offline)
  const [serverMembers, setServerMembers] = useState<Member[] | null>(null);
  const [serverSyncError, setServerSyncError] = useState(false);
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [rateBusyCurrency, setRateBusyCurrency] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Invite & Reset PIN modal/link state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviteScope, setInviteScope] = useState<ViewScope>('family');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [generatedLink, setGeneratedLink] = useState<{
    label: string;
    path: string;
  } | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<Member | null>(
    null,
  );

  // Category modal state
  const [catFilter, setCatFilter] = useState<'all' | TransactionType>('all');
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [catType, setCatType] = useState<TransactionType>('expense');
  const [catName, setCatName] = useState('');
  const [catIcon, setCatIcon] = useState<string>('Tag');
  const [catSubmitting, setCatSubmitting] = useState(false);

  // Owner recovery codes state
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [regeneratingCodes, setRegeneratingCodes] = useState(false);

  // Logout pending confirmation when outbox has unsynced items
  const [confirmLogout, setConfirmLogout] = useState(false);

  // Family code, invite links, and recovery codes are masked by default for shoulder-surfing privacy
  const [showFamilyCode, setShowFamilyCode] = useState(false);
  const [showGeneratedLink, setShowGeneratedLink] = useState(false);
  const [showRecoveryCodes, setShowRecoveryCodes] = useState(false);

  // Auto-hide revealed secrets whenever the tab/app goes to the background
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setShowFamilyCode(false);
        setShowGeneratedLink(false);
        setShowRecoveryCodes(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Mobile-only segmented hub (keeps all sections mounted on Desktop & jsdom)
  const isMobileHub = useMediaQuery('(max-width: 768px)');
  const [mobileSection, setMobileSection] = useState<'profile' | 'members' | 'categories'>('profile');

  const showProfileSection = !isMobileHub || !isAdminOrOwner || mobileSection === 'profile';
  const showMembersSection = !isMobileHub || mobileSection === 'members';
  const showCategoriesSection = !isMobileHub || mobileSection === 'categories';

  const membersList = serverMembers ?? localMembers;

  const ratesByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, EffectiveRateRow>();
    for (const row of localRates) {
      map.set(row.currency, row);
    }
    return map;
  }, [localRates]);

  // Keep draft inputs initialized from Dexie rates
  useEffect(() => {
    setRateDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const cur of FOREIGN_CURRENCIES) {
        const row = ratesByCurrency.get(cur);
        if (row && next[cur] === undefined) {
          next[cur] = String(row.rateToUzs);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [ratesByCurrency]);

  const refreshFamilyFromServer = useCallback(
    async (isActive: () => boolean = () => true) => {
      if (!isAdminOrOwner || !familyId) return;

      let hadError = false;
      await Promise.all([
        familyApiInstance
          .getMembers()
          .then(async (res) => {
            if (!isActive()) return;
            setServerMembers(res.members);
            await db.members.bulkPut(res.members).catch(() => undefined);
          })
          .catch(() => {
            hadError = true;
          }),
        familyApiInstance
          .getRates()
          .then(async (res) => {
            if (!isActive()) return;
            await db.rates.bulkPut(res.rates).catch(() => undefined);
            setRateDrafts((prev) => {
              const next = { ...prev };
              for (const row of res.rates) {
                if (row.currency !== 'UZS') {
                  next[row.currency] = String(row.rateToUzs);
                }
              }
              return next;
            });
          })
          .catch(() => {
            hadError = true;
          }),
      ]);
      if (isActive()) {
        setServerSyncError(hadError);
      }
    },
    [db, familyApiInstance, familyId, isAdminOrOwner],
  );

  // Refresh members & rates from Worker API when admin/owner opens page
  useEffect(() => {
    if (!isAdminOrOwner || !familyId) return;
    let active = true;
    void refreshFamilyFromServer(() => active);
    return () => {
      active = false;
    };
  }, [familyId, isAdminOrOwner, refreshFamilyFromServer]);

  const copyText = useCallback(
    async (text: string, key: string) => {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        } else if (typeof document !== 'undefined') {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand('copy');
          document.body.removeChild(textarea);
        }
      } catch {
        copied = false;
      }

      if (copied) {
        setCopiedKey(key);
        showToast({ message: t('app.copied') });
        setTimeout(() => {
          setCopiedKey((curr) => (curr === key ? null : curr));
        }, 2000);
      } else {
        setCopiedKey(null);
      }
    },
    [showToast, t],
  );

  const handleLanguageChange = (nextLocale: Locale) => {
    setLocale(nextLocale);
    void updateLocalPreferences({ locale: nextLocale });
    void familyApiInstance
      .updatePreferences({ language: nextLocale })
      .catch(() => undefined);
  };

  const handleThemeChange = (nextTheme: ThemePreference) => {
    setTheme(nextTheme);
    void updateLocalPreferences({ theme: nextTheme });
    void familyApiInstance
      .updatePreferences({ theme: nextTheme })
      .catch(() => undefined);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inviteName.trim();
    if (!trimmed) {
      showToast({ message: t('errors.requiredField') });
      return;
    }
    setInviteSubmitting(true);
    try {
      const res = await familyApiInstance.createMember({
        displayName: trimmed,
        role: inviteRole,
        viewScope: inviteScope,
        language: locale,
      });
      await db.members.put(res.member).catch(() => undefined);
      setServerMembers((prev) => [...(prev ?? localMembers), res.member]);
      setGeneratedLink({
        label: `${res.member.displayName} — ${t('family.inviteCreated')}`,
        path: res.invitePath,
      });
      setShowGeneratedLink(false);
      setInviteName('');
      setInviteRole('member');
      setInviteScope('family');
      setInviteOpen(false);
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleMemberPatch = async (
    member: Member,
    patch: { role?: Role; viewScope?: ViewScope },
  ) => {
    if (member.role === 'owner' && !isOwner) return;
    setMemberBusyId(member.id);
    try {
      const res = await familyApiInstance.updateMember(member.id, patch);
      await db.members.put(res.member).catch(() => undefined);
      setServerMembers((prev) =>
        (prev ?? localMembers).map((m) =>
          m.id === member.id ? res.member : m,
        ),
      );
      showToast({ message: t('family.memberUpdated') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleResetPin = async (member: Member) => {
    if (member.role === 'owner' && !isOwner) return;
    setMemberBusyId(member.id);
    try {
      const res = await familyApiInstance.resetMemberPin(member.id);
      setGeneratedLink({
        label: `${member.displayName} — ${t('family.pinResetCreated')}`,
        path: res.invitePath,
      });
      setShowGeneratedLink(false);
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleConfirmDeleteMember = async () => {
    if (!confirmRemoveMember) return;
    const target = confirmRemoveMember;
    setMemberBusyId(target.id);
    try {
      await familyApiInstance.deleteMember(target.id);
      const deletedAt = new Date().toISOString();
      await db.members
        .update(target.id, {
          isActive: false,
          deletedAt,
          updatedAt: deletedAt,
        })
        .catch(() => undefined);
      setServerMembers((prev) =>
        (prev ?? localMembers).filter((m) => m.id !== target.id),
      );
      setConfirmRemoveMember(null);
      showToast({ message: t('family.memberRemoved') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleSyncNow = async () => {
    await syncNow();
    if (isAdminOrOwner) {
      await refreshFamilyFromServer();
    }
  };

  const openNewCategoryModal = () => {
    setEditingCategory(null);
    setCatType('expense');
    setCatName('');
    setCatIcon('Tag');
    setCatModalOpen(true);
  };

  const openEditCategoryModal = (cat: Category) => {
    setEditingCategory(cat);
    setCatType(cat.type);
    setCatName(getCategoryLabel(cat));
    setCatIcon(cat.icon);
    setCatModalOpen(true);
  };

  const handleCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!familyId) return;
    const trimmed = catName.trim();
    if (!trimmed) {
      showToast({ message: t('errors.requiredField') });
      return;
    }
    setCatSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const maxOrder = localCategories.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0,
      );
      const entityId = editingCategory?.id ?? crypto.randomUUID();
      const preservedI18nKey =
        editingCategory?.i18nKey &&
        (trimmed === getCategoryLabel(editingCategory) ||
          trimmed === editingCategory.name)
          ? editingCategory.i18nKey
          : null;
      const payload: Category = editingCategory
        ? {
            ...editingCategory,
            type: catType,
            name: preservedI18nKey ? editingCategory.name : trimmed,
            // Preserve i18nKey unless the user actually renamed the category
            i18nKey: preservedI18nKey,
            icon: catIcon,
            updatedAt: nowIso,
            deletedAt: null,
          }
        : {
            id: entityId,
            familyId,
            type: catType,
            name: trimmed,
            i18nKey: null,
            icon: catIcon,
            isArchived: false,
            sortOrder: maxOrder + 1,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          };

      await sync.writeLocalAndQueue({
        entityType: 'category',
        entityId,
        action: 'upsert',
        payload,
        clientUpdatedAt: nowIso,
      });
      setCatModalOpen(false);
      showToast({ message: t('family.categorySaved') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setCatSubmitting(false);
    }
  };

  const handleToggleArchiveCategory = async (cat: Category) => {
    const nowIso = new Date().toISOString();
    try {
      await sync.writeLocalAndQueue({
        entityType: 'category',
        entityId: cat.id,
        action: 'upsert',
        payload: {
          ...cat,
          isArchived: !cat.isArchived,
          updatedAt: nowIso,
          deletedAt: null,
        },
        clientUpdatedAt: nowIso,
      });
      showToast({ message: t('family.categorySaved') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    }
  };

  const handleSaveRateOverride = async (
    currency: Exclude<CurrencyCode, 'UZS'>,
  ) => {
    const parsed = Number(rateDrafts[currency]);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      showToast({ message: t('errors.invalidAmount') });
      return;
    }
    setRateBusyCurrency(currency);
    try {
      const res = await familyApiInstance.setRateOverride(currency, parsed);
      await db.rates.bulkPut(res.rates);
      const updated = res.rates.find((r) => r.currency === currency);
      if (updated) {
        setRateDrafts((prev) => ({
          ...prev,
          [currency]: String(updated.rateToUzs),
        }));
      }
      showToast({ message: t('family.rateSaved') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setRateBusyCurrency(null);
    }
  };

  const handleClearRateOverride = async (
    currency: Exclude<CurrencyCode, 'UZS'>,
  ) => {
    setRateBusyCurrency(currency);
    try {
      const res = await familyApiInstance.deleteRateOverride(currency);
      await db.rates.bulkPut(res.rates);
      const reverted = res.rates.find((r) => r.currency === currency);
      if (reverted) {
        setRateDrafts((prev) => ({
          ...prev,
          [currency]: String(reverted.rateToUzs),
        }));
      }
      showToast({ message: t('family.rateReset') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setRateBusyCurrency(null);
    }
  };

  const handleRegenerateCodes = async () => {
    if (!isOwner) return;
    setRegeneratingCodes(true);
    try {
      const res = await familyApiInstance.regenerateRecoveryCodes();
      setRecoveryCodes(res.recoveryCodes);
      setShowRecoveryCodes(false);
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setRegeneratingCodes(false);
    }
  };

  const handleDownloadRecoveryCodes = () => {
    if (!recoveryCodes || !user) return;
    const lines = [
      `Oilaviy G'azna — ${user.familyName}`,
      `${t('family.familyCode')}: ${user.familyCode}`,
      `${t('auth.displayName')}: ${user.displayName}`,
      '',
      `${t('auth.recoveryCodesTitle')}:`,
      ...recoveryCodes.map((code, idx) => `${idx + 1}. ${code}`),
      '',
    ];
    const blob = new Blob([lines.join('\n')], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'oilaviy-gazna-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };

  const handleLogoutClick = () => {
    if (syncSnapshot.pendingCount > 0 && !confirmLogout) {
      setConfirmLogout(true);
      return;
    }
    void logout();
  };

  if (!user) {
    return <div />;
  }

  const roleLabel =
    user.role === 'owner'
      ? t('family.owner')
      : user.role === 'admin'
        ? t('family.admin')
        : t('family.member');

  const scopeLabel =
    user.viewScope === 'family' ? t('family.scopeFamily') : t('family.scopeOwn');

  const fullGeneratedUrl = generatedLink
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}${generatedLink.path}`
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header + Family Info Badges */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h1 className="og-page-title">{t('family.title')}</h1>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <Badge tone="neutral" size="md">
              {user.familyName}
            </Badge>
            <Badge tone="neutral" size="md">
              {user.displayName}
            </Badge>
            <Badge tone="accent" size="md">
              {roleLabel}
            </Badge>
            <Badge tone="neutral" size="md">
              {scopeLabel}
            </Badge>
          </div>
        </div>

        {/* Family Code Card (owner / admin — hidden by default for privacy) */}
        {isAdminOrOwner ? (
          <Card padding="sm" variant="elevated" className="og-family-code-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    color: 'var(--text-secondary)',
                  }}
                >
                  {t('family.familyCode')}
                </span>
                <span
                  className="tabular-nums"
                  data-testid="family-code-value"
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: '18px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    color: 'var(--text-heading)',
                    minWidth: '8ch',
                  }}
                >
                  {showFamilyCode
                    ? user.familyCode
                    : '•'.repeat(Math.max(6, user.familyCode.length))}
                </span>
              </div>
              <div className="og-action-pair">
                <button
                  type="button"
                  className="og-icon-btn"
                  aria-pressed={showFamilyCode}
                  aria-label={
                    showFamilyCode ? t('family.hideCode') : t('family.showCode')
                  }
                  title={
                    showFamilyCode ? t('family.hideCode') : t('family.showCode')
                  }
                  onClick={() => setShowFamilyCode((prev) => !prev)}
                >
                  {showFamilyCode ? (
                    <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void copyText(user.familyCode, 'familyCode')}
                  icon={
                    copiedKey === 'familyCode' ? (
                      <Check size={14} strokeWidth={1.75} />
                    ) : (
                      <Copy size={14} strokeWidth={1.75} />
                    )
                  }
                >
                  {copiedKey === 'familyCode'
                    ? t('app.copied')
                    : t('family.copyCode')}
                </Button>
              </div>
            </div>
          </Card>
        ) : null}
      </div>

      {/* Mobile-only 3-segment hub switcher (cuts 5-screen scroll to ~1.3 screens per tab on phones) */}
      {isMobileHub && isAdminOrOwner ? (
        <Tabs
          fullWidth
          variant="pill"
          activeTab={mobileSection}
          onChange={(next) =>
            setMobileSection(next as 'profile' | 'members' | 'categories')
          }
          ariaLabel={t('family.title')}
          tabs={[
            { id: 'profile', label: t('nav.settings') },
            { id: 'members', label: t('family.membersShort') },
            { id: 'categories', label: t('family.categories') },
          ]}
        />
      ) : null}

      {/* Personal Preferences + Sync & Account (visible to all roles) */}
      {showProfileSection ? (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
          gap: '20px',
        }}
      >
        <Card padding="md">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h2 className="og-subheading">{t('family.preferences')}</h2>

            <Select
              label={t('family.language')}
              value={locale}
              onChange={(e) => handleLanguageChange(e.target.value as Locale)}
            >
              <option value="uz">O&apos;zbekcha (UZ)</option>
              <option value="ru">Русский (RU)</option>
              <option value="en">English (EN)</option>
            </Select>

            <Select
              label={t('family.theme')}
              value={theme}
              onChange={(e) =>
                handleThemeChange(e.target.value as ThemePreference)
              }
            >
              <option value="light">{t('family.themeLight')}</option>
              <option value="dark">{t('family.themeDark')}</option>
              <option value="system">{t('family.themeSystem')}</option>
            </Select>

            <Select
              label={t('tx.currency')}
              value={displayCurrency}
              onChange={(e) =>
                setDisplayCurrency(e.target.value as CurrencyCode)
              }
            >
              {SUPPORTED_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </div>
        </Card>

        <Card padding="md">
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              height: '100%',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <h2 className="og-subheading">{t('family.syncAndAccount')}</h2>
                <Badge
                  tone={
                    syncSnapshot.status === 'synced'
                      ? 'positive'
                      : syncSnapshot.status === 'needs_reauth' ||
                          syncSnapshot.status === 'pending'
                        ? 'warning'
                        : 'neutral'
                  }
                  dot
                >
                  {syncSnapshot.status === 'pending'
                    ? t('sync.pending', { count: syncSnapshot.pendingCount })
                    : syncSnapshot.status === 'syncing'
                      ? t('sync.syncing')
                      : syncSnapshot.status === 'offline'
                        ? t('sync.offline')
                        : syncSnapshot.status === 'needs_reauth'
                          ? t('sync.needsReauth')
                          : t('sync.synced')}
                </Badge>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  fontSize: '13px',
                  color: 'var(--text-secondary)',
                }}
              >
                <span className="tabular-nums">
                  {t('sync.pendingCount', { count: syncSnapshot.pendingCount })}
                </span>
                <span className="tabular-nums">
                  {syncSnapshot.lastSyncedAt
                    ? t('sync.lastSynced', {
                        time: new Date(syncSnapshot.lastSyncedAt).toLocaleString(
                          locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'uz-UZ',
                        ),
                      })
                    : t('sync.neverSynced')}
                </span>
                {syncSnapshot.lastError ? (
                  <span style={{ color: 'var(--sem-danger)' }}>
                    {syncSnapshot.lastError}
                  </span>
                ) : null}
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleSyncNow()}
                  loading={syncSnapshot.status === 'syncing'}
                  icon={<RefreshCw size={14} strokeWidth={1.75} />}
                >
                  {t('sync.syncNow')}
                </Button>
                {syncSnapshot.failedCount > 0 || syncSnapshot.lastError ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void sync.clearFailedOutboxItems().then(() => {
                        if (typeof navigator === 'undefined' || navigator.onLine) {
                          void sync.bootstrapPull();
                        }
                      });
                    }}
                  >
                    {t('sync.clearFailed')}
                  </Button>
                ) : null}
              </div>
            </div>

            <div
              style={{
                borderTop: '1px solid var(--border-hairline)',
                paddingTop: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {syncSnapshot.pendingCount > 0
                  ? `${t('sync.pendingCount', { count: syncSnapshot.pendingCount })}. ${t('auth.logoutWarning')}`
                  : t('auth.logoutWarning')}
              </p>
              {confirmLogout ? (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmLogout(false)}
                  >
                    {t('app.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void logout()}
                    icon={<LogOut size={14} strokeWidth={1.75} />}
                  >
                    {t('auth.logout')}
                  </Button>
                </div>
              ) : (
                <div>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={handleLogoutClick}
                    icon={<LogOut size={14} strokeWidth={1.75} />}
                  >
                    {t('auth.logout')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>
      ) : null}

      {/* Admin & Owner Sections */}
      {isAdminOrOwner ? (
        <>
          {/* Member Management + Exchange Rates */}
          {showMembersSection ? (
            <>
              {syncSnapshot.status === 'offline' ? (
                <div className="og-partial-banner" role="status">
                  <span>{t('family.offlineReadOnlyHint')}</span>
                </div>
              ) : serverSyncError ? (
                <div className="og-partial-banner" role="alert">
                  <span>{t('family.serverSyncError')}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void refreshFamilyFromServer()}
                    icon={<RefreshCw size={13} strokeWidth={1.75} />}
                  >
                    {t('app.retry')}
                  </Button>
                </div>
              ) : null}

              <Card padding="md">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Users size={18} strokeWidth={1.75} aria-hidden="true" />
                  <h2 className="og-subheading">{t('family.members')}</h2>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setInviteOpen(true)}
                  icon={<UserPlus size={14} strokeWidth={1.75} />}
                >
                  {t('family.inviteMember')}
                </Button>
              </div>

              {generatedLink && fullGeneratedUrl ? (
                <div
                  className="og-sensitive-panel"
                  style={{
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-input-box)',
                    border: '1px solid var(--border-strong)',
                    backgroundColor: 'var(--bg-panel)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-heading)',
                      }}
                    >
                      {generatedLink.label}
                    </span>
                    <code
                      data-testid="generated-link-value"
                      style={{
                        fontSize: '12px',
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-secondary)',
                        wordBreak: 'break-all',
                      }}
                    >
                      {showGeneratedLink
                        ? fullGeneratedUrl
                        : `${typeof window !== 'undefined' ? window.location.origin : ''}/join/••••••••`}
                    </code>
                  </div>
                  <div className="og-action-pair">
                    <button
                      type="button"
                      className="og-icon-btn"
                      aria-pressed={showGeneratedLink}
                      aria-label={
                        showGeneratedLink ? t('family.hideLink') : t('family.showLink')
                      }
                      title={
                        showGeneratedLink ? t('family.hideLink') : t('family.showLink')
                      }
                      onClick={() => setShowGeneratedLink((prev) => !prev)}
                    >
                      {showGeneratedLink ? (
                        <EyeOff size={15} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void copyText(fullGeneratedUrl, 'inviteLink')}
                      icon={
                        copiedKey === 'inviteLink' ? (
                          <Check size={14} strokeWidth={1.75} />
                        ) : (
                          <Copy size={14} strokeWidth={1.75} />
                        )
                      }
                    >
                      {copiedKey === 'inviteLink' ? t('app.copied') : t('app.copy')}
                    </Button>
                    <button
                      type="button"
                      className="og-icon-btn"
                      aria-label={t('app.close')}
                      title={t('app.close')}
                      onClick={() => {
                        setGeneratedLink(null);
                        setShowGeneratedLink(false);
                      }}
                    >
                      <X size={15} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : null}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {membersList.map((member) => {
                  const isRowOwner = member.role === 'owner';
                  const isSelf = member.id === user.memberId;
                  const rowProtected = isRowOwner && !isOwner;
                  const rowBusy = memberBusyId === member.id;

                  return (
                    <div
                      key={member.id}
                      data-testid={`member-row-${member.id}`}
                      style={{
                        padding: '14px 16px',
                        borderRadius: 'var(--radius-input-box)',
                        border: '1px solid var(--border-hairline)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '14px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                          minWidth: '160px',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '15px',
                              fontWeight: 600,
                              color: 'var(--text-heading)',
                            }}
                          >
                            {member.displayName}
                          </span>
                          {isSelf ? (
                            <Badge tone="neutral" size="sm">
                              {t('family.youBadge')}
                            </Badge>
                          ) : null}
                          <Badge
                            tone={isRowOwner ? 'accent' : 'neutral'}
                            size="sm"
                          >
                            {member.role === 'owner'
                              ? t('family.owner')
                              : member.role === 'admin'
                                ? t('family.admin')
                                : t('family.member')}
                          </Badge>
                        </div>
                        <span
                          style={{
                            fontSize: '12px',
                            color: 'var(--text-muted)',
                          }}
                        >
                          {member.hasPin
                            ? t('family.pinActive')
                            : isRowOwner
                              ? t('auth.loginWithPassword')
                              : t('family.pinPending')}
                        </span>
                      </div>

                      <div className="og-member-controls-grid">
                        <div style={{ minWidth: '120px' }}>
                          <Select
                            aria-label={t('family.memberRole')}
                            className="og-input--sm"
                            value={member.role}
                            disabled={isRowOwner || rowProtected || rowBusy}
                            onChange={(e) =>
                              void handleMemberPatch(member, {
                                role: e.target.value as Role,
                              })
                            }
                          >
                            {isRowOwner ? (
                              <option value="owner">{t('family.owner')}</option>
                            ) : null}
                            <option value="admin">{t('family.admin')}</option>
                            <option value="member">{t('family.member')}</option>
                          </Select>
                        </div>

                        <div style={{ minWidth: '148px' }}>
                          <Select
                            aria-label={t('family.viewScope')}
                            className="og-input--sm"
                            value={member.role === 'member' ? member.viewScope : 'family'}
                            disabled={rowProtected || rowBusy || member.role !== 'member'}
                            onChange={(e) =>
                              void handleMemberPatch(member, {
                                viewScope: e.target.value as ViewScope,
                              })
                            }
                          >
                            <option value="family">
                              {t('family.scopeFamily')}
                            </option>
                            <option value="own">{t('family.scopeOwn')}</option>
                          </Select>
                        </div>

                        {!isRowOwner ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={rowProtected || rowBusy}
                            onClick={() => void handleResetPin(member)}
                            icon={<KeyRound size={14} strokeWidth={1.75} />}
                          >
                            {t('family.pinResetShort')}
                          </Button>
                        ) : null}

                        {!isRowOwner && !isSelf ? (
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={rowBusy}
                            onClick={() => setConfirmRemoveMember(member)}
                            aria-label={t('family.removeMember')}
                            icon={<Trash2 size={14} strokeWidth={1.75} />}
                          >
                            {t('app.delete')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Exchange Rates Panel */}
          <Card padding="md">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h2 className="og-subheading">{t('family.rates')}</h2>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                  gap: '14px',
                }}
              >
                {FOREIGN_CURRENCIES.map((currency) => {
                  const row = ratesByCurrency.get(currency);
                  const isManual = row?.source === 'manual';
                  const busy = rateBusyCurrency === currency;

                  return (
                    <div
                      key={currency}
                      data-testid={`rate-row-${currency}`}
                      style={{
                        padding: '16px',
                        borderRadius: 'var(--radius-input-box)',
                        border: '1px solid var(--border-hairline)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '15px',
                            fontWeight: 700,
                            color: 'var(--text-heading)',
                          }}
                        >
                          1 {currency}
                        </span>
                        <Badge tone={isManual ? 'accent' : 'neutral'} size="sm">
                          {isManual
                            ? t('family.manualOverride')
                            : t('family.cbuRate')}
                        </Badge>
                      </div>

                      <div
                        className="tabular-nums"
                        style={{
                          fontSize: '20px',
                          fontWeight: 700,
                          color: 'var(--text-heading)',
                        }}
                      >
                        {row ? `${formatRateDisplay(row.rateToUzs)} ${t('family.uzsUnit')}` : '—'}
                      </div>

                      <Input
                        label={`${currency} (${t('family.effectiveRate')})`}
                        type="number"
                        inputMode="decimal"
                        enterKeyHint="done"
                        step="any"
                        min="0.01"
                        tabular
                        boxRadius
                        value={rateDrafts[currency] ?? ''}
                        onChange={(e) =>
                          setRateDrafts((prev) => ({
                            ...prev,
                            [currency]: e.target.value,
                          }))
                        }
                      />

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={busy}
                          onClick={() => void handleSaveRateOverride(currency)}
                        >
                          {t('family.saveRate')}
                        </Button>
                        {isManual ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void handleClearRateOverride(currency)
                            }
                          >
                            {t('family.clearOverride')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
              </Card>
            </>
          ) : null}

          {/* Custom Categories Manager */}
          {showCategoriesSection ? (
          <Card padding="md">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <h2 className="og-subheading">{t('family.categories')}</h2>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={openNewCategoryModal}
                  icon={<Plus size={14} strokeWidth={1.75} />}
                >
                  {t('family.addCategory')}
                </Button>
              </div>

              <div
                role="group"
                aria-label={t('feed.filterByType')}
                style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}
              >
                {(
                  [
                    { id: 'all', label: t('app.all') },
                    { id: 'expense', label: t('tx.expense') },
                    { id: 'income', label: t('tx.income') },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="og-pill-control"
                    aria-pressed={catFilter === opt.id}
                    onClick={() => setCatFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {localCategories.filter(
                (cat) => catFilter === 'all' || cat.type === catFilter,
              ).length === 0 ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                    padding: '16px',
                    borderRadius: 'var(--radius-inner)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                    {t('family.noCategoriesInFilter')}
                  </span>
                  {catFilter !== 'all' ? (
                    <Button variant="secondary" size="sm" onClick={() => setCatFilter('all')}>
                      {t('app.all')}
                    </Button>
                  ) : null}
                </div>
              ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
                  gap: '10px',
                }}
              >
                {localCategories
                  .filter((cat) => catFilter === 'all' || cat.type === catFilter)
                  .map((cat) => (
                  <div
                    key={cat.id}
                    data-testid={`category-row-${cat.id}`}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-input-box)',
                      border: '1px solid var(--border-hairline)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      opacity: cat.isArchived ? 0.58 : 1,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        minWidth: 0,
                        flex: 1,
                        overflow: 'hidden',
                      }}
                    >
                      <span
                        style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '9999px',
                          border: '1px solid var(--border-hairline)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <CategoryIcon name={cat.icon} size={15} />
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <span
                          style={{
                            fontSize: '14px',
                            fontWeight: 500,
                            color: 'var(--text-heading)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {getCategoryLabel(cat)}
                        </span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                          <Badge tone="neutral" size="sm">
                            {cat.type === 'expense'
                              ? t('tx.expense')
                              : t('tx.income')}
                          </Badge>
                          {cat.isArchived ? (
                            <Badge tone="warning" size="sm">
                              {t('family.archivedBadge')}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="og-action-pair">
                      <button
                        type="button"
                        className="og-icon-btn"
                        aria-label={t('app.edit')}
                        title={t('app.edit')}
                        onClick={() => openEditCategoryModal(cat)}
                      >
                        <Pencil size={14} strokeWidth={1.75} />
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="og-cat-archive-btn"
                        aria-label={
                          cat.isArchived
                            ? t('family.restoreCategory')
                            : t('family.archiveCategory')
                        }
                        title={
                          cat.isArchived
                            ? t('family.restoreCategory')
                            : t('family.archiveCategory')
                        }
                        onClick={() => void handleToggleArchiveCategory(cat)}
                        icon={
                          cat.isArchived ? (
                            <ArchiveRestore size={14} strokeWidth={1.75} />
                          ) : (
                            <Archive size={14} strokeWidth={1.75} />
                          )
                        }
                      >
                        <span className="og-cat-archive-label">
                          {cat.isArchived
                            ? t('family.restoreCategory')
                            : t('family.archiveCategory')}
                        </span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              )}
            </div>
          </Card>
          ) : null}
        </>
      ) : null}

      {/* Owner-Only Recovery Codes Regenerator */}
      {isOwner && showProfileSection ? (
        <Card padding="md">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
                  <h2 className="og-subheading">{t('auth.recoveryCodesTitle')}</h2>
                </div>
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  {t('family.recoveryCodesWarning')}
                </p>
              </div>

              <Button
                variant="secondary"
                size="sm"
                loading={regeneratingCodes}
                onClick={() => void handleRegenerateCodes()}
                icon={<KeyRound size={14} strokeWidth={1.75} />}
              >
                {t('family.regenerateCodes')}
              </Button>
            </div>

            {recoveryCodes ? (
              <div
                className="og-sensitive-panel"
                style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
              >
                <div className="og-recovery-grid">
                  {recoveryCodes.map((code, idx) => (
                    <div
                      key={`${idx}-${code}`}
                      className="tabular-nums"
                      style={{
                        padding: '12px',
                        borderRadius: 'var(--radius-input-box)',
                        border: '1px solid var(--border-hairline)',
                        backgroundColor: 'var(--bg-panel)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: '13px',
                        fontWeight: 600,
                        textAlign: 'center',
                        color: 'var(--text-heading)',
                        letterSpacing: '0.04em',
                      }}
                    >
                      {showRecoveryCodes ? code : '••••-••••'}
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-pressed={showRecoveryCodes}
                    onClick={() => setShowRecoveryCodes((prev) => !prev)}
                    icon={
                      showRecoveryCodes ? (
                        <EyeOff size={14} strokeWidth={1.75} />
                      ) : (
                        <Eye size={14} strokeWidth={1.75} />
                      )
                    }
                  >
                    {showRecoveryCodes
                      ? t('family.hideCodes')
                      : t('family.showCodes')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void copyText(recoveryCodes.join('\n'), 'recoveryCodes')
                    }
                    icon={
                      copiedKey === 'recoveryCodes' ? (
                        <Check size={14} strokeWidth={1.75} />
                      ) : (
                        <Copy size={14} strokeWidth={1.75} />
                      )
                    }
                  >
                    {copiedKey === 'recoveryCodes'
                      ? t('app.copied')
                      : t('app.copy')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadRecoveryCodes}
                    icon={<Download size={14} strokeWidth={1.75} />}
                  >
                    {t('family.downloadTxt')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setRecoveryCodes(null);
                      setShowRecoveryCodes(false);
                    }}
                    icon={<X size={14} strokeWidth={1.75} />}
                  >
                    {t('app.close')}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}

      {/* Invite Member Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t('family.inviteMember')}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setInviteOpen(false)}
            >
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-invite-member-form"
              variant="primary"
              loading={inviteSubmitting}
            >
              {t('app.confirm')}
            </Button>
          </>
        }
      >
        <form
          id="og-invite-member-form"
          onSubmit={(e) => void handleInviteSubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
        >
          <Input
            id="invite-display-name"
            label={t('family.memberName')}
            value={inviteName}
            onChange={(e) => setInviteName(e.target.value)}
            autoComplete="name"
            enterKeyHint="done"
            required
          />
          <Select
            id="invite-role"
            label={t('family.memberRole')}
            value={inviteRole}
            onChange={(e) =>
              setInviteRole(e.target.value as 'member' | 'admin')
            }
          >
            <option value="member">{t('family.member')}</option>
            <option value="admin">{t('family.admin')}</option>
          </Select>
          <Select
            id="invite-scope"
            label={t('family.viewScope')}
            value={inviteScope}
            onChange={(e) => setInviteScope(e.target.value as ViewScope)}
          >
            <option value="family">{t('family.scopeFamily')}</option>
            <option value="own">{t('family.scopeOwn')}</option>
          </Select>
        </form>
      </Modal>

      {/* Confirm Remove Member Modal — names object & states exact consequence (§7) */}
      <Modal
        open={confirmRemoveMember !== null}
        onClose={() => setConfirmRemoveMember(null)}
        title={
          confirmRemoveMember
            ? `${confirmRemoveMember.displayName} — ${t('family.removeMember')}`
            : t('family.removeMember')
        }
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setConfirmRemoveMember(null)}
            >
              {t('app.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={
                confirmRemoveMember !== null &&
                memberBusyId === confirmRemoveMember.id
              }
              onClick={() => void handleConfirmDeleteMember()}
            >
              {t('app.delete')}
            </Button>
          </>
        }
      >
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {confirmRemoveMember
            ? t('family.removeMemberConfirm', { name: confirmRemoveMember.displayName })
            : ''}
        </p>
      </Modal>

      {/* Create / Edit Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={
          editingCategory
            ? t('family.editCategory')
            : t('family.addCategory')
        }
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setCatModalOpen(false)}
            >
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-category-form"
              variant="primary"
              loading={catSubmitting}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-category-form"
          onSubmit={(e) => void handleCategorySubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
        >
          <Select
            id="cat-type"
            label={t('feed.filterByType')}
            value={catType}
            onChange={(e) => setCatType(e.target.value as TransactionType)}
          >
            <option value="expense">{t('tx.expense')}</option>
            <option value="income">{t('tx.income')}</option>
          </Select>

          <Input
            id="cat-name"
            label={t('family.categoryName')}
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            required
          />

          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '12px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Select
                id="cat-icon"
                label={t('family.categoryIcon')}
                value={catIcon}
                onChange={(e) => setCatIcon(e.target.value)}
              >
                {CATEGORY_ICON_OPTIONS.map((iconName) => (
                  <option key={iconName} value={iconName}>
                    {CATEGORY_ICON_LABELS[iconName]?.[locale] ?? iconName}
                  </option>
                ))}
              </Select>
            </div>
            <span
              aria-hidden="true"
              style={{
                width: '44px',
                height: '44px',
                borderRadius: 'var(--radius-input-box)',
                border: '1px solid var(--border-hairline)',
                backgroundColor: 'var(--bg-panel)',
                color: 'var(--text-heading)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <CategoryIcon name={catIcon} size={18} />
            </span>
          </div>
        </form>
      </Modal>
    </div>
  );
}
