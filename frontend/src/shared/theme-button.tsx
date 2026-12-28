import { useSyncExternalStore } from 'react';
import { Icon } from './icons';
import { onThemeChange, theme, toggleTheme } from './theme';

export function ThemeButton() {
  const current = useSyncExternalStore(onThemeChange, theme);
  const next = current === 'dark' ? 'light' : 'dark';
  return (
    <button id="theme-btn" type="button" className="button icon-button" onClick={toggleTheme}
      aria-label={`Use the ${next} theme`} title={`Use the ${next} theme`}>
      <Icon name={next} />
    </button>
  );
}
