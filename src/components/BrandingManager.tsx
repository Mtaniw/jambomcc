import { useEffect } from 'react';
import { useSettings } from '../hooks/useSettings';

export default function BrandingManager() {
  const { settings } = useSettings();

  useEffect(() => {
    const iconSrc =
      settings.favicon || settings.logoRed || settings.logoUrl || settings.logoWhite || '';

    if (iconSrc) {
      let iconLink: HTMLLinkElement | null = document.querySelector("link[rel~='icon']");
      if (!iconLink) {
        iconLink = document.createElement('link');
        iconLink.rel = 'icon';
        document.getElementsByTagName('head')[0].appendChild(iconLink);
      }
      iconLink.href = iconSrc;

      let appleLink: HTMLLinkElement | null = document.querySelector("link[rel='apple-touch-icon']");
      if (!appleLink) {
        appleLink = document.createElement('link');
        appleLink.rel = 'apple-touch-icon';
        document.getElementsByTagName('head')[0].appendChild(appleLink);
      }
      appleLink.href = iconSrc;
    }

    // Update App Name in Title if needed
    if (settings.systemName) {
      document.title = settings.systemName;
    }
  }, [settings.favicon, settings.logoRed, settings.logoUrl, settings.logoWhite, settings.systemName]);

  return null;
}
