import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLayoutStore as layout } from '@/stores/layoutStore';

describe('workspace preferences after a client update', () => {
  it('restores the saved layout on reopening the editor and retains its actions', async () => {
    const original = layout.getInitialState();
    try {
      layout.setState(original, true);
      layout.getState().togglePanel();
      layout.getState().setSidebarWidth(362);
      const saved = localStorage.getItem('layout-storage')!;
      layout.setState(original, true);
      localStorage.setItem('layout-storage', saved);
      await layout.persist.rehydrate();
      expect(layout.getState()).toMatchObject({ panelOpen: false, sidebarWidth: 362 });
      layout.getState().togglePanel();
      expect(layout.getState().panelOpen).toBe(true);
    } finally {
      layout.setState(original, true);
      layout.persist.clearStorage();
    }
  });
  it('only refreshes a theme subscriber for changes to the selected value', () => {
    let renders = 0;
    const hook = renderHook(() => {
      renders++;
      return layout(s => s.darkMode);
    });
    try {
      const before = renders;
      act(() => layout.getState().toggleSidebar());
      expect(renders).toBe(before);
      act(() => layout.getState().toggleDarkMode());
      expect(hook.result.current).toBe(true);
      expect(renders).toBeGreaterThan(before);
    } finally {
      hook.unmount();
      layout.setState(layout.getInitialState(), true);
      layout.persist.clearStorage();
    }
  });
});
