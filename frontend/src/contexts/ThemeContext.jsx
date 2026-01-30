import { createContext, useContext, useEffect, useState, useCallback } from 'react';

const ThemeContext = createContext(null);

// Theme options
export const THEMES = {
  LIGHT: 'light',
  DARK: 'dark',
  SYSTEM: 'system'
};

// Color scheme presets
export const COLOR_SCHEMES = {
  default: {
    primary: '#6366f1',
    accent: '#10b981'
  },
  ocean: {
    primary: '#0ea5e9',
    accent: '#06b6d4'
  },
  sunset: {
    primary: '#f97316',
    accent: '#eab308'
  },
  forest: {
    primary: '#22c55e',
    accent: '#14b8a6'
  },
  royal: {
    primary: '#8b5cf6',
    accent: '#ec4899'
  }
};

const STORAGE_KEY = 'docverify-theme';
const COLOR_SCHEME_KEY = 'docverify-color-scheme';

/**
 * ThemeProvider - Manages theme (dark/light/system) and color schemes
 */
export const ThemeProvider = ({ children }) => {
  const [theme, setThemeState] = useState(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored || THEMES.SYSTEM;
  });
  
  const [colorScheme, setColorSchemeState] = useState(() => {
    const stored = localStorage.getItem(COLOR_SCHEME_KEY);
    return stored || 'default';
  });
  
  const [resolvedTheme, setResolvedTheme] = useState('light');

  // Resolve actual theme (handling 'system' preference)
  const resolveTheme = useCallback(() => {
    if (theme === THEMES.SYSTEM) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches 
        ? THEMES.DARK 
        : THEMES.LIGHT;
    }
    return theme;
  }, [theme]);

  // Apply theme to document
  useEffect(() => {
    const resolved = resolveTheme();
    setResolvedTheme(resolved);
    
    // Update document class
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    
    // Update meta theme-color for mobile browsers
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute(
        'content', 
        resolved === 'dark' ? '#0f172a' : '#ffffff'
      );
    }
    
    // Store preference
    localStorage.setItem(STORAGE_KEY, theme);
  }, [theme, resolveTheme]);

  // Apply color scheme CSS variables
  useEffect(() => {
    const scheme = COLOR_SCHEMES[colorScheme] || COLOR_SCHEMES.default;
    const root = document.documentElement;
    
    root.style.setProperty('--color-primary', scheme.primary);
    root.style.setProperty('--color-accent', scheme.accent);
    
    localStorage.setItem(COLOR_SCHEME_KEY, colorScheme);
  }, [colorScheme]);

  // Listen for system theme changes
  useEffect(() => {
    if (theme !== THEMES.SYSTEM) return;
    
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      const resolved = resolveTheme();
      setResolvedTheme(resolved);
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(resolved);
    };
    
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme, resolveTheme]);

  // Public methods
  const setTheme = useCallback((newTheme) => {
    if (Object.values(THEMES).includes(newTheme)) {
      setThemeState(newTheme);
    }
  }, []);

  const setColorScheme = useCallback((scheme) => {
    if (COLOR_SCHEMES[scheme]) {
      setColorSchemeState(scheme);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState(current => {
      if (current === THEMES.LIGHT) return THEMES.DARK;
      if (current === THEMES.DARK) return THEMES.SYSTEM;
      return THEMES.LIGHT;
    });
  }, []);

  const isDark = resolvedTheme === THEMES.DARK;

  const value = {
    theme,
    resolvedTheme,
    isDark,
    setTheme,
    toggleTheme,
    colorScheme,
    setColorScheme,
    colorSchemes: COLOR_SCHEMES
  };

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};

export default ThemeContext;
