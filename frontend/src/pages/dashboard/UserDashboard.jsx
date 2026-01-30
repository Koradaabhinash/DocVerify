import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useState, useEffect, useCallback } from 'react';
import { 
  HiHome, 
  HiUpload, 
  HiDocumentText, 
  HiCog,
  HiMenuAlt2,
  HiX,
  HiBell,
  HiSearch,
  HiCollection,
  HiPencilAlt,
  HiDocumentAdd
} from 'react-icons/hi';
import Logo from '../../components/Logo';
import Breadcrumb from '../../components/Breadcrumb';
import GlassNavIcon from '../../components/animations/GlassIcons/GlassNavIcon';
import UserDropdown from '../../components/UserDropdown';
import api from '../../services/api';

const UserDashboard = () => {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    // Remember sidebar state
    return localStorage.getItem('sidebarCollapsed') === 'true';
  });

  // Save sidebar state to localStorage
  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', sidebarCollapsed.toString());
  }, [sidebarCollapsed]);

  // Search functionality
  const handleSearch = useCallback(async (query) => {
    if (!query.trim()) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }
    
    try {
      const result = await api.getCertificates();
      if (result.success) {
        const filtered = result.data.filter(cert => 
          cert.title?.toLowerCase().includes(query.toLowerCase()) ||
          cert.certificateId?.toLowerCase().includes(query.toLowerCase()) ||
          cert.verificationSummary?.holderName?.toLowerCase().includes(query.toLowerCase())
        ).slice(0, 5);
        setSearchResults(filtered);
        setShowSearchResults(true);
      }
    } catch (error) {
      console.error('Search error:', error);
    }
  }, []);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      handleSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, handleSearch]);

  const handleSearchResultClick = (cert) => {
    setShowSearchResults(false);
    setSearchQuery('');
    navigate(`/dashboard/certificates/${cert.certificateId}`);
  };

  // Close search results when clicking outside
  useEffect(() => {
    const handleClickOutside = () => setShowSearchResults(false);
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  const menuItems = [
    { name: 'Dashboard', icon: HiHome, path: '/dashboard' },
    { name: 'WYSIWYG Editor', icon: HiPencilAlt, path: '/dashboard/create' },
    { name: 'Issue Document', icon: HiDocumentAdd, path: '/dashboard/issue' },
    { name: 'Bulk Issue', icon: HiCollection, path: '/dashboard/bulk-issue' },
    { name: 'Upload Document', icon: HiUpload, path: '/dashboard/upload' },
    { name: 'My Documents', icon: HiDocumentText, path: '/dashboard/certificates' },
    { name: 'Settings', icon: HiCog, path: '/dashboard/settings' },
  ];

  return (
    <div className="min-h-screen flex">
      {/* Sidebar - Desktop */}
      <aside 
        className={`hidden lg:flex flex-col glass-sidebar transition-all duration-300 ease-in-out
          ${sidebarCollapsed ? 'w-20' : 'w-64'}`}
      >
        {/* Logo Section */}
        <div className={`p-4 ${sidebarCollapsed ? 'flex justify-center' : ''}`}>
          <NavLink to="/" className="flex items-center gap-2">
            <Logo className="h-10 w-10 flex-shrink-0" />
            {!sidebarCollapsed && (
              <span className="text-xl font-bold text-white font-display text-glow-sm">DocVerify</span>
            )}
          </NavLink>
        </div>
        
        {/* Collapse Toggle Button - Three lines below logo */}
        <div className={`px-4 pb-4 ${sidebarCollapsed ? 'flex justify-center' : ''}`}>
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 
              transition-all border border-white/10 hover:border-primary-500/40"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <HiMenuAlt2 className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className={`flex-1 py-6 space-y-1 ${sidebarCollapsed ? 'px-2' : 'px-4'}`}>
          {menuItems.map((item) => (
            <div key={item.path} className="relative group">
              <GlassNavIcon
                to={item.path}
                icon={item.icon}
                label={sidebarCollapsed ? '' : item.name}
                color="primary"
                end={item.path === '/dashboard'}
                collapsed={sidebarCollapsed}
              />
              {/* Tooltip for collapsed state */}
              {sidebarCollapsed && (
                <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 z-50 
                  opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity">
                  <div className="bg-dark-100 border border-white/10 text-white text-sm 
                    px-3 py-2 rounded-lg whitespace-nowrap shadow-xl">
                    {item.name}
                  </div>
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Footer with Panel Label */}
        {!sidebarCollapsed && (
          <div className="p-4 border-t border-white/10">
            <div className="px-3 py-2 bg-primary-600/20 text-primary-300 text-xs font-medium rounded-lg text-center">
              User Panel
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Sidebar */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setSidebarOpen(false)}></div>
          <aside className="absolute left-0 top-0 bottom-0 w-64 glass-sidebar">
            <div className="p-6 flex items-center justify-between">
              <NavLink to="/" className="flex items-center gap-2">
                <Logo className="h-10 w-10" />
                <span className="text-xl font-bold text-white font-display text-glow-sm">DocVerify</span>
              </NavLink>
              <button 
                onClick={() => setSidebarOpen(false)}
                className="text-gray-400 hover:text-white"
              >
                <HiX className="w-6 h-6" />
              </button>
            </div>

            <nav className="px-4 py-6 space-y-1">
              {menuItems.map((item) => (
                <GlassNavIcon
                  key={item.path}
                  to={item.path}
                  icon={item.icon}
                  label={item.name}
                  color="primary"
                  end={item.path === '/dashboard'}
                  onClick={() => setSidebarOpen(false)}
                />
              ))}
            </nav>

            <div className="absolute bottom-0 left-0 right-0 p-4 border-t border-white/10">
              <div className="px-3 py-2 bg-primary-600/20 text-primary-300 text-xs font-medium rounded-lg text-center">
                User Panel
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col">
        {/* Top Header */}
        <header className="glass-header px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden text-gray-400 hover:text-white"
              >
                <HiMenuAlt2 className="w-6 h-6" />
              </button>
              
              <div className="hidden sm:flex items-center gap-3 glass-input rounded-xl px-4 py-2.5 w-80 relative">
                <HiSearch className="w-5 h-5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search documents..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => searchQuery && setShowSearchResults(true)}
                  className="bg-transparent border-none outline-none text-white placeholder-gray-500 w-full"
                />
                
                {/* Search Results Dropdown */}
                {showSearchResults && searchResults.length > 0 && (
                  <div 
                    className="absolute top-full left-0 right-0 mt-2 bg-dark-200 rounded-xl border border-white/10 
                      shadow-xl overflow-hidden z-50"
                  >
                    {searchResults.map((cert) => (
                      <button
                        key={cert.certificateId}
                        onClick={() => handleSearchResultClick(cert)}
                        className="w-full px-4 py-3 text-left hover:bg-white/5 transition-colors flex items-center gap-3"
                      >
                        <HiDocumentText className="w-5 h-5 text-primary-400 flex-shrink-0" />
                        <div className="min-w-0">
                          <p className="text-white text-sm truncate">{cert.title}</p>
                          <p className="text-gray-500 text-xs font-mono">{cert.certificateId}</p>
                        </div>
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        setShowSearchResults(false);
                        navigate('/dashboard/certificates');
                      }}
                      className="w-full px-4 py-2 text-center text-primary-400 text-sm hover:bg-white/5 
                        border-t border-white/10"
                    >
                      View all documents
                    </button>
                  </div>
                )}
                
                {showSearchResults && searchQuery && searchResults.length === 0 && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-dark-200 rounded-xl border border-white/10 
                    shadow-xl p-4 z-50">
                    <p className="text-gray-400 text-sm text-center">No documents found</p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button className="relative text-gray-400 hover:text-white p-2 rounded-xl hover:bg-white/5">
                <HiBell className="w-6 h-6" />
              </button>
              
              {/* User Dropdown with Sign Out */}
              <UserDropdown />
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 p-6 overflow-y-auto">
          <Breadcrumb className="mb-4" />
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default UserDashboard;
