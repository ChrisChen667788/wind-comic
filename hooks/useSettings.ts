import { useState, useEffect } from 'react';

export interface Settings {
  language: string;
  theme: string;
  notifications: {
    email: boolean;
    push: boolean;
    updates: boolean;
  };
  privacy: {
    profilePublic: boolean;
    showActivity: boolean;
  };
}

const DEFAULT_SETTINGS: Settings = {
  language: 'zh-CN',
  theme: 'dark',
  notifications: {
    email: true,
    push: true,
    updates: true,
  },
  privacy: {
    profilePublic: false,
    showActivity: true,
  },
};

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // 从 localStorage 加载设置
    const loadSettings = (event?: StorageEvent) => {
      if (event?.key && event.key !== 'app_settings') return;
      try {
        const stored = localStorage.getItem('app_settings');
        const saved = stored ? JSON.parse(stored) : {};
        setSettings({
          ...DEFAULT_SETTINGS, ...saved,
          notifications: { ...DEFAULT_SETTINGS.notifications, ...saved?.notifications },
          privacy: { ...DEFAULT_SETTINGS.privacy, ...saved?.privacy },
        });
      } catch (error) {
        console.error('Failed to load settings:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadSettings();
    window.addEventListener('storage', loadSettings);
    return () => window.removeEventListener('storage', loadSettings);
  }, []);

  const updateSettings = (newSettings: Partial<Settings>) => {
    const updated = { ...settings, ...newSettings };
    setSettings(updated);

    try {
      localStorage.setItem('app_settings', JSON.stringify(updated));
    } catch (error) {
      console.error('Failed to save settings:', error);
    }
  };

  return { settings, updateSettings, isLoading };
}
