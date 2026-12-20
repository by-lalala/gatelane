import { useTheme } from '../theme';

export function ThemeToggle() {
  const [mode, toggle] = useTheme();
  const isLight = mode === 'light';
  return (
    <button
      type="button"
      className={`theme-toggle ${isLight ? 'theme-toggle-light' : ''}`}
      onClick={toggle}
      role="switch"
      aria-checked={isLight}
      aria-label={isLight ? '切换到夜晚模式' : '切换到白天模式'}
      title={isLight ? '当前为白天模式，点击切换到夜晚模式' : '当前为夜晚模式，点击切换到白天模式'}
    >
      <span className="theme-toggle-icon theme-toggle-sun" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
      </span>
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-knob" />
      </span>
      <span className="theme-toggle-icon theme-toggle-moon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
          <path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z" />
        </svg>
      </span>
      <span className="theme-toggle-label">{isLight ? '白天' : '夜晚'}</span>
    </button>
  );
}
