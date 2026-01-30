import { useState, useRef, useEffect } from 'react';
import { useTheme, THEMES, COLOR_SCHEMES } from '../contexts/ThemeContext';

// Icons
const SunIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
  </svg>
);

const MoonIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
  </svg>
);

const SystemIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
  </svg>
);

const PaletteIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
  </svg>
);

/**
 * ThemeToggle - Simple toggle button for theme switching
 */
export const ThemeToggle = ({ className = '' }) => {
  const { theme, toggleTheme, isDark } = useTheme();
  
  const getIcon = () => {
    if (theme === THEMES.SYSTEM) return <SystemIcon />;
    if (theme === THEMES.DARK) return <MoonIcon />;
    return <SunIcon />;
  };
  
  const getLabel = () => {
    if (theme === THEMES.SYSTEM) return 'System theme';
    if (theme === THEMES.DARK) return 'Dark mode';
    return 'Light mode';
  };
  
  return (
    <button
      onClick={toggleTheme}
      className={`p-2 rounded-lg transition-colors duration-200 
        text-gray-600 dark:text-gray-300 
        hover:bg-gray-100 dark:hover:bg-gray-800 
        focus:outline-none focus:ring-2 focus:ring-primary-500 ${className}`}
      title={getLabel()}
      aria-label={getLabel()}
    >
      {getIcon()}
    </button>
  );
};

/**
 * ThemeSelector - Dropdown menu for theme and color scheme selection
 */
export const ThemeSelector = ({ className = '' }) => {
  const { theme, setTheme, isDark, colorScheme, setColorScheme, colorSchemes } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('theme');
  const dropdownRef = useRef(null);
  
  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  
  const themeOptions = [
    { value: THEMES.LIGHT, label: 'Light', icon: <SunIcon /> },
    { value: THEMES.DARK, label: 'Dark', icon: <MoonIcon /> },
    { value: THEMES.SYSTEM, label: 'System', icon: <SystemIcon /> }
  ];
  
  const colorOptions = Object.entries(colorSchemes).map(([key, value]) => ({
    value: key,
    label: key.charAt(0).toUpperCase() + key.slice(1),
    colors: value
  }));
  
  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-3 py-2 rounded-lg transition-colors duration-200
          text-gray-600 dark:text-gray-300 
          hover:bg-gray-100 dark:hover:bg-gray-800 
          focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        {isDark ? <MoonIcon /> : <SunIcon />}
        <span className="text-sm font-medium hidden sm:inline">Theme</span>
        <svg className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      
      {isOpen && (
        <div className="absolute right-0 mt-2 w-64 rounded-xl shadow-lg z-50
          bg-white dark:bg-gray-800 
          border border-gray-200 dark:border-gray-700
          overflow-hidden">
          
          {/* Tabs */}
          <div className="flex border-b border-gray-200 dark:border-gray-700">
            <button
              onClick={() => setActiveTab('theme')}
              className={`flex-1 px-4 py-3 text-sm font-medium transition-colors
                ${activeTab === 'theme' 
                  ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500' 
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}
            >
              Mode
            </button>
            <button
              onClick={() => setActiveTab('colors')}
              className={`flex-1 px-4 py-3 text-sm font-medium transition-colors
                ${activeTab === 'colors' 
                  ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500' 
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}
            >
              Colors
            </button>
          </div>
          
          {/* Theme Options */}
          {activeTab === 'theme' && (
            <div className="p-2">
              {themeOptions.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    setTheme(option.value);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors
                    ${theme === option.value 
                      ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400' 
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                >
                  <span className="flex-shrink-0">{option.icon}</span>
                  <span className="font-medium">{option.label}</span>
                  {theme === option.value && (
                    <svg className="w-5 h-5 ml-auto" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          )}
          
          {/* Color Scheme Options */}
          {activeTab === 'colors' && (
            <div className="p-2">
              {colorOptions.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    setColorScheme(option.value);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors
                    ${colorScheme === option.value 
                      ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400' 
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                >
                  <div className="flex gap-1">
                    <div 
                      className="w-4 h-4 rounded-full" 
                      style={{ backgroundColor: option.colors.primary }}
                    />
                    <div 
                      className="w-4 h-4 rounded-full" 
                      style={{ backgroundColor: option.colors.accent }}
                    />
                  </div>
                  <span className="font-medium">{option.label}</span>
                  {colorScheme === option.value && (
                    <svg className="w-5 h-5 ml-auto" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ThemeToggle;
