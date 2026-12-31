import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AdminSidebar } from './AdminSidebar';
import { useAuthStore } from '../../store/authStore';
import { authService } from '../../services/authService';

interface AdminLayoutContextValue {
  openMobileSidebar: () => void;
}

export const AdminLayoutContext = createContext<AdminLayoutContextValue>({
  openMobileSidebar: () => {},
});

export const useAdminLayout = () => useContext(AdminLayoutContext);

interface AdminLayoutProps {
  activeItemId?: string;
  children: React.ReactNode;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({ activeItemId, children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { logout } = useAuthStore();
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  useEffect(() => {
    setIsMobileSidebarOpen(false);
  }, [location.pathname]);

  const contextValue = useMemo(
    () => ({
      openMobileSidebar: () => setIsMobileSidebarOpen(true),
    }),
    []
  );

  const handleLogout = async () => {
    await authService.logout();
    logout();
    navigate('/');
  };

  return (
    <AdminLayoutContext.Provider value={contextValue}>
      <div className="min-h-screen bg-surface">
        <AdminSidebar
          activeItemId={activeItemId}
          mobileOpen={isMobileSidebarOpen}
          onMobileClose={() => setIsMobileSidebarOpen(false)}
          onLogout={handleLogout}
          onSettings={() => navigate('/admin/settings')}
        />
        <div className="md:ml-64 min-h-screen">{children}</div>
      </div>
    </AdminLayoutContext.Provider>
  );
};
