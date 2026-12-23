import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useI18n } from '../../i18n/use-i18n';
import {
  askToInstall,
  currentInstallWay,
  isIos,
  putOffInstall,
  useInstall,
  type InstallWay,
} from '../../pwa/install';
import { Button, Modal, useToast } from '../ui';
import { SIGN_IN_PATH } from '../../../shared/paths';

/** Phones have no Uzbek system menus, so the names of the rows are given as the phone itself shows them. */
function systemLabels(): { homeScreen: string; add: string; install: string } {
  return navigator.language?.toLowerCase().startsWith('ru')
    ? { homeScreen: 'На экран «Домой»', add: 'Добавить', install: 'Установить приложение' }
    : { homeScreen: 'Add to Home Screen', add: 'Add', install: 'Install app' };
}

function InstallSteps({ way }: { way: InstallWay }): React.ReactElement {
  const { t } = useI18n();
  const labels = systemLabels();
  if (way === 'inapp') {
    const browser = isIos(navigator) ? 'Safari' : 'Chrome';
    return <p className="og-install-note">{t('install.inApp', { browser })}</p>;
  }
  const steps =
    way === 'ios'
      ? [
          t('install.iosShare'),
          t('install.pick', { label: labels.homeScreen }),
          t('install.confirm', { label: labels.add }),
        ]
      : [t('install.openMenu'), t('install.pick', { label: labels.install })];
  return (
    <>
      <ol className="og-install-steps">
        {steps.map((step, idx) => (
          <li key={step}>
            <span className="og-install-steps__no" aria-hidden="true">
              {way === 'ios' && idx === 0 ? <Share size={16} strokeWidth={1.75} /> : idx + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="og-install-note">{t(way === 'ios' ? 'install.iosNote' : 'install.menuNote')}</p>
    </>
  );
}

function InstallButton({ variant }: { variant: 'primary' | 'secondary' }): React.ReactElement {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [steps, setSteps] = useState<InstallWay | null>(null);

  const handleClick = async () => {
    if (currentInstallWay() !== 'prompt') {
      setSteps(currentInstallWay());
      return;
    }
    const outcome = await askToInstall();
    if (outcome === 'accepted') showToast({ message: t('install.done') });
    if (outcome === 'unavailable') setSteps('menu');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${SIGN_IN_PATH}`);
      showToast({ message: t('install.copied') });
    } catch {
      showToast({ message: `${window.location.origin}${SIGN_IN_PATH}` });
    }
  };

  return (
    <>
      <Button
        variant={variant}
        onClick={() => void handleClick()}
        icon={<Download size={16} strokeWidth={1.75} />}
      >
        {t('install.button')}
      </Button>
      <Modal
        open={steps !== null}
        onClose={() => setSteps(null)}
        title={t('install.stepsTitle')}
        size="sm"
        footer={
          steps === 'inapp' ? (
            <Button variant="primary" onClick={() => void copyLink()}>
              {t('install.copyLink')}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setSteps(null)}>
              {t('app.close')}
            </Button>
          )
        }
      >
        {steps ? <InstallSteps way={steps} /> : null}
      </Modal>
    </>
  );
}

/** The dashboard card. «Later» hides it for a month, the settings keep the button. */
export function InstallCard(): React.ReactElement | null {
  const { t } = useI18n();
  const { way, putOff } = useInstall();
  if (way === 'installed' || putOff) return null;
  return (
    <section className="og-install" aria-label={t('install.title')} data-testid="install-card">
      <img src="/icons/icon-192.png" alt="" width={56} height={56} className="og-install__icon" />
      <div className="og-install__text">
        <h2 className="og-subheading">{t('install.title')}</h2>
        <p>{t('install.body')}</p>
      </div>
      <InstallButton variant="primary" />
      <button
        type="button"
        className="og-icon-btn og-install__later"
        aria-label={t('install.later')}
        title={t('install.later')}
        onClick={putOffInstall}
      >
        <X size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </section>
  );
}

/** The same button in the settings, always there until the app is installed. */
export function InstallSetting(): React.ReactElement | null {
  const { t } = useI18n();
  const { way } = useInstall();
  if (way === 'installed') return null;
  return (
    <div className="og-field og-field--full">
      <span className="og-field__label">{t('install.title')}</span>
      <div>
        <InstallButton variant="secondary" />
      </div>
    </div>
  );
}
