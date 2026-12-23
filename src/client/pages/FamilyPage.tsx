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
  House,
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
import { formatMoney, SUPPORTED_CURRENCIES } from '../../shared/money';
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
  ChoiceGroup,
  Fact,
  PersonFact,
  PersonMark,
  Input,
  Modal,
  Select,
  Tabs,
  useToast,
} from '../components/ui';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { useTheme } from '../context/ThemeContext';
import { localDb, type OilaviyLocalDb, type SyncOutboxItem } from '../db/local-db';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { InstallSetting } from '../components/layout/InstallApp';
import { useI18n } from '../i18n/use-i18n';
import { serverErrorText } from '../i18n/server-error';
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
  if (t && err instanceof ApiError) return serverErrorText(err, t);
  return fallback;
}

/** A moment as a person says it: 24 Dek 2026, 03:00. */
function formatLocalMoment(iso: string, formatDate: (iso: string) => string): string {
  const at = new Date(iso);
  const two = (value: number): string => String(value).padStart(2, '0');
  const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${formatDate(date)}, ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** What the waiting entry was about, in the words of the person: its name or note and its sum. */
function describeUnsent(
  op: SyncOutboxItem,
  t: ReturnType<typeof useI18n>['t'],
  locale: Locale,
): string {
  const { note, title, name, amountMinor, currency } = op.payload;
  const label = [title, name, note].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
  const sum =
    typeof amountMinor === 'number' && typeof currency === 'string'
      ? formatMoney(amountMinor, currency as CurrencyCode, locale)
      : null;
  return [label ?? t('sync.unsentEntry'), sum].filter(Boolean).join(', ');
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
    refreshMe,
    logout,
    updateLocalPreferences,
    updatePreferences,
  } = useSession();
  const { theme, setTheme } = useTheme();
  const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
  const { locale, setLocale, t, getCategoryLabel, formatDate } = useI18n();
  const { showToast } = useToast();

  const isOwner = user?.role === 'owner';
  const isAdminOrOwner = user?.role === 'owner' || user?.role === 'admin';
  const familyId = user?.familyId ?? '';
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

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
  const [confirmDropUnsent, setConfirmDropUnsent] = useState(false);
  const failedOutbox = useLiveQuery(
    () => db.syncOutbox.where('status').equals('failed').sortBy('createdAt'),
    [db],
    [],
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
  const [inviteLogin, setInviteLogin] = useState('');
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
  const [deleteFamilyOpen, setDeleteFamilyOpen] = useState(false);
  const [deleteFamilyName, setDeleteFamilyName] = useState('');
  const [deleteFamilyPassword, setDeleteFamilyPassword] = useState('');
  const [deleteFamilyBusy, setDeleteFamilyBusy] = useState(false);
  const [deleteFamilyError, setDeleteFamilyError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferPassword, setTransferPassword] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferCodes, setTransferCodes] = useState<string[] | null>(null);
  const [transferNewOwnerName, setTransferNewOwnerName] = useState('');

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
      try {
        const res = await familyApiInstance.getMembers();
        if (isActive()) {
          setServerMembers(res.members);
          await db.members.bulkPut(res.members).catch(() => undefined);
        }
      } catch {
        hadError = true;
      }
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
    void updatePreferences({ locale: nextLocale });
  };

  const handleThemeChange = (nextTheme: ThemePreference) => {
    void updatePreferences({ theme: nextTheme });
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast({ message: t('family.onlineOnlyAction') });
      return;
    }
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
        ...(inviteLogin.trim() ? { login: inviteLogin.trim() } : {}),
      });
      await db.members.put(res.member).catch(() => undefined);
      setServerMembers((prev) => [...(prev ?? localMembers), res.member]);
      setGeneratedLink({
        label: `${res.member.displayName} — ${t('family.inviteCreated')}`,
        path: res.invitePath,
      });
      setShowGeneratedLink(false);
      setInviteName('');
      setInviteLogin('');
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
    if (patch.role === 'owner') return;
    setMemberBusyId(member.id);
    try {
      const nowIso = new Date().toISOString();
      const nextRole = patch.role ?? member.role;
      const nextScope = patch.viewScope ?? member.viewScope;
      await sync.writeLocalAndQueue({
        entityType: 'member_role',
        entityId: member.id,
        action: 'upsert',
        payload: {
          memberId: member.id,
          role: nextRole,
          viewScope: nextScope,
          updatedAt: nowIso,
        },
        clientUpdatedAt: nowIso,
      });
      const updatedMember: Member = {
        ...member,
        role: nextRole,
        viewScope: nextScope,
        updatedAt: nowIso,
      };
      setServerMembers((prev) =>
        (prev ?? localMembers).map((m) =>
          m.id === member.id ? updatedMember : m,
        ),
      );
      if (member.id === user?.memberId && patch.viewScope) {
        await updateLocalPreferences({ viewScope: patch.viewScope });
      }
      showToast({ message: t('family.memberUpdated') });
    } catch (err) {
      showToast({ message: getErrorMessage(err, t('errors.generic'), t) });
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleResetPin = async (member: Member) => {
    if (member.role === 'owner' && !isOwner) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast({ message: t('family.onlineOnlyAction') });
      return;
    }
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
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast({ message: t('family.onlineOnlyAction') });
      return;
    }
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
      const nowIso = new Date().toISOString();
      await sync.writeLocalAndQueue({
        entityType: 'rate_override',
        entityId: currency,
        action: 'upsert',
        payload: {
          currency,
          rateToUzs: parsed,
          updatedAt: nowIso,
          deletedAt: null,
        },
        clientUpdatedAt: nowIso,
      });
      const effective = await db.rates.get(currency);
      if (effective) {
        setRateDrafts((prev) => ({
          ...prev,
          [currency]: String(effective.rateToUzs),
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
      const nowIso = new Date().toISOString();
      await sync.writeLocalAndQueue({
        entityType: 'rate_override',
        entityId: currency,
        action: 'delete',
        payload: { currency, deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      });
      const reverted = await db.rates.get(currency);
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

  const handleDeleteFamilySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || deleteFamilyBusy) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setDeleteFamilyError(t('family.onlineOnlyAction'));
      return;
    }
    setDeleteFamilyBusy(true);
    setDeleteFamilyError(null);
    try {
      await familyApiInstance.deleteFamily({
        password: deleteFamilyPassword,
        confirmFamilyName: deleteFamilyName.trim(),
      });
      setDeleteFamilyOpen(false);
      await logout();
    } catch (err) {
      setDeleteFamilyError(getErrorMessage(err, t('errors.generic'), t));
    } finally {
      setDeleteFamilyBusy(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || transferBusy) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setTransferError(t('family.onlineOnlyAction'));
      return;
    }
    if (!transferTargetId) {
      setTransferError(t('errors.requiredField'));
      return;
    }
    setTransferBusy(true);
    setTransferError(null);
    try {
      const res = await familyApiInstance.transferOwnership({
        targetMemberId: transferTargetId,
        password: transferPassword,
      });
      setTransferNewOwnerName(res.newOwner.displayName);
      setTransferCodes(res.recoveryCodes);
      setTransferOpen(false);
      setTransferPassword('');
      setTransferTargetId('');
      await refreshMe();
      await refreshFamilyFromServer();
    } catch (err) {
      setTransferError(getErrorMessage(err, t('errors.generic'), t));
    } finally {
      setTransferBusy(false);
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
    <div
      className="og-family-page"
      style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
    >
      {/* Header + Family Info Badges */}
      <div className="og-lid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0, maxWidth: '100%' }}>
          <h1 className="og-page-title">{t('family.title')}</h1>
          <div className="og-facts og-facts--lid">
            <Fact icon={House}>{user.familyName}</Fact>
            <PersonFact name={user.displayName} />
            <Fact icon={ShieldCheck}>{roleLabel}</Fact>
            <Fact icon={Eye}>{scopeLabel}</Fact>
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
                    fontSize: 'var(--fs-small)',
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

            <ChoiceGroup<Locale>
              label={t('family.language')}
              value={locale}
              options={[
                { value: 'uz', label: "O'zbekcha" },
                { value: 'ru', label: 'Русский' },
                { value: 'en', label: 'English' },
              ]}
              onChange={handleLanguageChange}
            />
            <ChoiceGroup<ThemePreference>
              label={t('family.theme')}
              value={theme}
              options={[
                { value: 'light', label: t('family.themeLight') },
                { value: 'dark', label: t('family.themeDark') },
                { value: 'system', label: t('family.themeSystem') },
              ]}
              onChange={handleThemeChange}
            />
            <ChoiceGroup<CurrencyCode>
              label={t('tx.currency')}
              value={displayCurrency}
              options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
              onChange={setDisplayCurrency}
            />
            <InstallSetting />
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
                    failedOutbox.length > 0
                      ? 'warning'
                      : syncSnapshot.status === 'synced'
                      ? 'positive'
                      : syncSnapshot.status === 'needs_reauth' ||
                          syncSnapshot.status === 'server_error' ||
                          syncSnapshot.status === 'pending'
                        ? 'warning'
                        : 'neutral'
                  }
                  dot
                >
                  {failedOutbox.length > 0
                    ? t('sync.failed', { count: failedOutbox.length })
                    : syncSnapshot.status === 'pending'
                    ? t('sync.pending', { count: syncSnapshot.pendingCount })
                    : syncSnapshot.status === 'syncing'
                      ? t('sync.syncing')
                      : syncSnapshot.status === 'offline'
                        ? t('sync.offline')
                        : syncSnapshot.status === 'server_error'
                          ? t('sync.serverError')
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
                  fontSize: 'var(--fs-small)',
                  color: 'var(--text-secondary)',
                }}
              >
                {syncSnapshot.pendingCount > 0 ? (
                  <span className="tabular-nums">
                    {t('sync.pendingCount', { count: syncSnapshot.pendingCount })}
                  </span>
                ) : null}
                <span className="tabular-nums">
                  {syncSnapshot.lastSyncedAt
                    ? t('sync.lastSynced', {
                        time: formatLocalMoment(syncSnapshot.lastSyncedAt, formatDate),
                      })
                    : t('sync.neverSynced')}
                </span>
                {syncSnapshot.status === 'server_error' ? (
                  <span>{t('sync.serverErrorHint')}</span>
                ) : null}
                {failedOutbox.length > 0 ? (
                  <div className="og-unsent">
                    <b>{t('sync.unsentTitle')}</b>
                    <ul>
                      {failedOutbox.slice(0, 5).map((op) => (
                        <li key={op.opId}>
                          <span>{describeUnsent(op, t, locale)}</span>
                          <span>
                            {/changed on server|no longer exists/i.test(op.errorMessage ?? '')
                              ? t('sync.unsentConflict')
                              : t('sync.unsentRejected')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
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
                {failedOutbox.length > 0 ? (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void sync.retryFailedOutboxItems()}
                    >
                      {t('sync.retryUnsent')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDropUnsent(true)}>
                      {t('sync.dropUnsent')}
                    </Button>
                  </>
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
              <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)' }}>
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
              <div className="og-plan-top">
                <h2 className="og-subheading">{t('family.members')}</h2>
                <Button
                  aria-label={t('family.inviteMember')}
                  variant="secondary"
                  size="sm"
                  disabled={isBrowserOffline}
                  onClick={() => setInviteOpen(true)}
                  icon={<UserPlus size={14} strokeWidth={1.75} />}
                >
                  <span className="og-plan-top__long">{t('family.inviteMember')}</span>
                  <span className="og-plan-top__short">{t('app.add')}</span>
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
                        fontSize: 'var(--fs-small)',
                        fontWeight: 500,
                        color: 'var(--text-heading)',
                      }}
                    >
                      {generatedLink.label}
                    </span>
                    <code
                      data-testid="generated-link-value"
                      style={{
                        fontSize: 'var(--fs-small)',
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

              <div className="og-member-list">
                {membersList.map((member) => {
                  const isRowOwner = member.role === 'owner';
                  const isSelf = member.id === user.memberId;
                  const rowProtected = isRowOwner && !isOwner;
                  const rowBusy = memberBusyId === member.id;

                  return (
                    <div
                      key={member.id}
                      data-testid={`member-row-${member.id}`}
                      className="og-member-row"
                    >
                      <div className="og-mini og-member-row__who">
                        <PersonMark name={member.displayName} large />
                        <div className="og-mini__main">
                          <div className="og-member-row__name">
                            <span className="og-entry__name">{member.displayName}</span>
                            {isSelf ? (
                              <Badge tone="positive" size="sm">
                                {t('family.youBadge')}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="og-facts">
                            <Fact icon={ShieldCheck}>
                              {member.role === 'owner'
                                ? t('family.owner')
                                : member.role === 'admin'
                                  ? t('family.admin')
                                  : t('family.member')}
                            </Fact>
                            <Fact icon={KeyRound}>
                              {member.hasPin
                                ? t('family.pinActive')
                                : isRowOwner
                                  ? t('auth.loginWithPassword')
                                  : t('family.pinPending')}
                            </Fact>
                          </div>
                        </div>
                      </div>

                      <div className="og-member-controls-grid">
                        <div style={{ minWidth: '120px' }}>
                          <Select
                            label={t('family.memberRole')}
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
                            label={t('family.viewScope')}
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
                        padding: '12px 0',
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
                        <Badge tone="neutral" size="sm">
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
              <div className="og-plan-top">
                <h2 className="og-subheading">{t('family.categories')}</h2>
                <Button
                  aria-label={t('family.addCategory')}
                  variant="secondary"
                  size="sm"
                  onClick={openNewCategoryModal}
                  icon={<Plus size={14} strokeWidth={1.75} />}
                >
                  <span className="og-plan-top__long">{t('family.addCategory')}</span>
                  <span className="og-plan-top__short">{t('app.add')}</span>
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
                    padding: '12px 0',
                  }}
                >
                  <span style={{ fontSize: 'var(--fs-body)', color: 'var(--text-secondary)' }}>
                    {t('family.noCategoriesInFilter')}
                  </span>
                  {catFilter !== 'all' ? (
                    <Button variant="secondary" size="sm" onClick={() => setCatFilter('all')}>
                      {t('app.all')}
                    </Button>
                  ) : null}
                </div>
              ) : (
              <div className="og-cat-list">
                {localCategories
                  .filter((cat) => catFilter === 'all' || cat.type === catFilter)
                  .map((cat) => (
                  <div
                    key={cat.id}
                    data-testid={`category-row-${cat.id}`}
                    className="og-cat-row"
                    data-faded={cat.isArchived ? 'true' : undefined}
                  >
                    <div className="og-mini">
                      <span className={`og-token og-token--sm ${cat.type === 'income' ? 'og-token--in' : 'og-token--out'}`}>
                        <CategoryIcon name={cat.icon} size={15} />
                      </span>
                      <div className="og-mini__main">
                        <span className="og-entry__name">{getCategoryLabel(cat)}</span>
                        <div className="og-facts">
                          <span>{cat.type === 'expense' ? t('tx.expense') : t('tx.income')}</span>
                          {cat.isArchived ? (
                            <Badge tone="warning" size="sm">
                              {t('family.archivedBadge')}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="og-plan__tools">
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
                <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)' }}>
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
                        padding: '8px 4px',
                        fontSize: 'var(--fs-small)',
                        fontWeight: 500,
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

      {isOwner && showProfileSection ? (
        <Card padding="md">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
              <h2 className="og-subheading">{t('family.dangerZone')}</h2>
            </div>
            <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {t('family.dangerZoneHint')}
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Button
                variant="secondary"
                size="sm"
                disabled={isBrowserOffline}
                onClick={() => {
                  setTransferError(null);
                  setTransferPassword('');
                  setTransferTargetId('');
                  setTransferOpen(true);
                }}
                icon={<ShieldCheck size={14} strokeWidth={1.75} />}
              >
                {t('family.transferOwnership')}
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={isBrowserOffline}
                onClick={() => {
                  setDeleteFamilyError(null);
                  setDeleteFamilyName('');
                  setDeleteFamilyPassword('');
                  setDeleteFamilyOpen(true);
                }}
                icon={<Trash2 size={14} strokeWidth={1.75} />}
              >
                {t('family.deleteFamily')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Modal
        open={deleteFamilyOpen}
        onClose={() => setDeleteFamilyOpen(false)}
        title={t('family.deleteFamily')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteFamilyOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-delete-family-form"
              variant="danger"
              loading={deleteFamilyBusy}
            >
              {t('family.deleteFamily')}
            </Button>
          </>
        }
      >
        <form
          id="og-delete-family-form"
          onSubmit={(e) => void handleDeleteFamilySubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <p style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)', lineHeight: 1.5 }}>
            {t('family.deleteFamilyWarning')}
          </p>
          <Input
            id="delete-family-name"
            label={t('family.typeFamilyName')}
            value={deleteFamilyName}
            onChange={(e) => setDeleteFamilyName(e.target.value)}
            autoComplete="off"
            required
          />
          <Input
            id="delete-family-password"
            label={t('auth.password')}
            type="password"
            value={deleteFamilyPassword}
            onChange={(e) => setDeleteFamilyPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          {deleteFamilyError ? (
            <p role="alert" style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)' }}>
              {deleteFamilyError}
            </p>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title={t('family.transferOwnership')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTransferOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-transfer-ownership-form"
              variant="primary"
              loading={transferBusy}
            >
              {t('app.confirm')}
            </Button>
          </>
        }
      >
        <form
          id="og-transfer-ownership-form"
          onSubmit={(e) => void handleTransferSubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {t('family.transferOwnershipHint')}
          </p>
          <Select
            id="transfer-target"
            label={t('family.transferTarget')}
            value={transferTargetId}
            onChange={(e) => setTransferTargetId(e.target.value)}
            required
          >
            <option value="">—</option>
            {membersList
              .filter((m) => m.role !== 'owner' && m.id !== user.memberId)
              .map((m) => {
                const ready = Boolean(m.hasLogin && m.hasPassword);
                return (
                  <option key={m.id} value={m.id} disabled={!ready}>
                    {m.displayName}
                    {ready ? '' : ' — ' + t('family.transferNeedsCredentials')}
                  </option>
                );
              })}
          </Select>
          <Input
            id="transfer-password"
            label={t('auth.password')}
            type="password"
            value={transferPassword}
            onChange={(e) => setTransferPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          {transferError ? (
            <p role="alert" style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)' }}>
              {transferError}
            </p>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={transferCodes !== null}
        onClose={() => setTransferCodes(null)}
        title={t('family.transferComplete')}
        size="sm"
        footer={
          <Button variant="primary" onClick={() => setTransferCodes(null)}>
            {t('app.close')}
          </Button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {t('family.transferCodesFor', { name: transferNewOwnerName })}
          </p>
          <div className="og-recovery-grid">
            {(transferCodes ?? []).map((code, idx) => (
              <div
                key={`${idx}-${code}`}
                className="tabular-nums"
                style={{
                  padding: '8px 4px',
                  fontSize: 'var(--fs-small)',
                  fontWeight: 500,
                  textAlign: 'center',
                  color: 'var(--text-heading)',
                  letterSpacing: '0.04em',
                }}
              >
                {code}
              </div>
            ))}
          </div>
          <p style={{ fontSize: 'var(--fs-small)', color: 'var(--sem-danger)', lineHeight: 1.5 }}>
            {t('family.transferCodesWarning')}
          </p>
        </div>
      </Modal>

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
          <Input
            id="invite-login"
            label={t('family.loginOptional')}
            value={inviteLogin}
            onChange={(e) => setInviteLogin(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            hint={t('family.loginOptionalHint')}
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
            ? t('family.removeMemberTitle', { name: confirmRemoveMember.displayName })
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
        <p style={{ fontSize: 'var(--fs-body)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {confirmRemoveMember
            ? t('family.removeMemberConfirm', { name: confirmRemoveMember.displayName })
            : ''}
        </p>
      </Modal>

      <Modal
        open={confirmDropUnsent}
        onClose={() => setConfirmDropUnsent(false)}
        title={t('sync.dropTitle', { count: failedOutbox.length })}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDropUnsent(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDropUnsent(false);
                void sync.clearFailedOutboxItems().then(() => {
                  if (typeof navigator === 'undefined' || navigator.onLine) {
                    void sync.bootstrapPull();
                  }
                });
              }}
            >
              {t('app.delete')}
            </Button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--fs-body)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {t('sync.dropBody')}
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
          <ChoiceGroup<TransactionType>
            label={t('feed.filterByType')}
            value={catType}
            options={[
              { value: 'expense', label: t('tx.expense') },
              { value: 'income', label: t('tx.income') },
            ]}
            onChange={setCatType}
          />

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