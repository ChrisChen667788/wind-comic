'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useLayoutStore } from '@/stores/layoutStore';
import { useEffect } from 'react';

export default function ThemeToggle() {
  const uiText = useWorkbenchText();
  const { darkMode, toggleDarkMode } = useLayoutStore();

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  return (
    <button
      onClick={toggleDarkMode}
      className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
      aria-label={uiText("切换主题")}
      title={darkMode ? uiText("切换到浅色模式") : uiText("切换到深色模式")}
    >
      {darkMode ? '🌙' : '☀️'}
    </button>
  );
}
