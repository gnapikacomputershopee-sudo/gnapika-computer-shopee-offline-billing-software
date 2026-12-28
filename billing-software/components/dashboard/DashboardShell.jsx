'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './DashboardShell.module.css';
import { Settings, PanelLeftClose, PanelLeftOpen, Maximize2, Minimize2, LayoutDashboard, Users, Receipt, Warehouse, ShoppingCart, Wrench, BarChart3, UserCheck, FileSpreadsheet, Wallet, Target, CalendarCheck, Inbox, Monitor, BookOpen, ArrowUpRight, } from 'lucide-react';
import { HeaderNav } from './HeaderNav';
const iconMap = {
    LayoutDashboard,
    Target,
    Inbox,
    Receipt,
    FileSpreadsheet,
    Wrench,
    Users,
    Warehouse,
    ShoppingCart,
    BarChart3,
    CalendarCheck,
    Wallet,
    UserCheck,
    BookOpen,
};
export function DashboardShell({ children, orgName, userEmail, userName, role = 'Staff', isOwner = false, allowedNav, }) {
    const pathname = usePathname();
    // State: Sidebar visibility
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    // State: Screen full-width mode (occupies entire screen width)
    const [isFullWidth, setIsFullWidth] = useState(false);
    // State: Browser OS fullscreen
    const [isFullscreen, setIsFullscreen] = useState(false);
    // Load user preference from localStorage on mount
    useEffect(() => {
        try {
            const savedSidebar = localStorage.getItem('gnapika_sidebar_open');
            if (savedSidebar !== null) {
                setIsSidebarOpen(savedSidebar === 'true');
            }
            const savedWidth = localStorage.getItem('gnapika_full_width');
            if (savedWidth !== null) {
                setIsFullWidth(savedWidth === 'true');
            }
        }
        catch { }
        // Check if initial screen is small (auto-collapse on mobile)
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            setIsSidebarOpen(false);
        }
    }, []);
    // Keyboard shortcut: Ctrl + B or Cmd + B to toggle sidebar
    useEffect(() => {
        const handleKeyDown = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                e.preventDefault();
                toggleSidebar();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isSidebarOpen]);
    // Listen to fullscreen changes
    useEffect(() => {
        const handleFullscreenChange = () => {
            setIsFullscreen(!!document.fullscreenElement);
        };
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
    }, []);
    const toggleSidebar = () => {
        setIsSidebarOpen((prev) => {
            const next = !prev;
            try {
                localStorage.setItem('gnapika_sidebar_open', String(next));
            }
            catch { }
            return next;
        });
    };
    const toggleFullWidth = () => {
        setIsFullWidth((prev) => {
            const next = !prev;
            try {
                localStorage.setItem('gnapika_full_width', String(next));
            }
            catch { }
            return next;
        });
    };
    const toggleFullscreen = async () => {
        try {
            if (!document.fullscreenElement) {
                await document.documentElement.requestFullscreen();
            }
            else {
                await document.exitFullscreen();
            }
        }
        catch (err) {
            console.warn('Fullscreen request failed:', err);
        }
    };
    const current = allowedNav.find(item => item.href === pathname)
        || allowedNav.find(item => item.href !== '/dashboard' && pathname.startsWith(item.href + '/'));
    const canBill = allowedNav.some(item => item.perm === 'billing');
    const pageName = pathname.startsWith('/dashboard/settings') ? 'Settings' : current?.name || 'Dashboard';
    const groups = [
        ['Overview', ['Dashboard']],
        ['Sales', ['Billing / POS', 'Quotations', 'CRM & Pipeline']],
        ['Operations', ['Inventory', 'Purchases', 'Services', 'App Requests & Chat']],
        ['People', ['Customers', 'Attendance', 'Staff & Roles']],
        ['Finance', ['Accounts', 'Daily Expenses', 'Reports']],
    ];
    const closeOnMobile = () => { if (window.innerWidth < 1024) setIsSidebarOpen(false); };
    return (<div className={styles.frame}>
      {isSidebarOpen && <button type="button" className={styles.backdrop} onClick={toggleSidebar} aria-label="Close navigation"/>}
      <aside id="work-navigation" className={`${styles.rail} ${isSidebarOpen ? styles.railOpen : ''}`}>
        <Link href="/dashboard" className={styles.identity} onClick={() => { if (window.innerWidth < 1024)
        setIsSidebarOpen(false); }}>
          <span className={styles.monogram} aria-hidden="true">G</span>
          <span><strong>Gnapika Desk</strong><small>{orgName}</small></span>
        </Link>
        {canBill && <a className={styles.register} href="/terminal"><Monitor size={17}/> Billing register <ArrowUpRight size={14}/></a>}
        <nav aria-label="Shop navigation">
          {groups.map(([name,links]) => {
            const items=links.map(label=>allowedNav.find(item=>item.name===label)).filter(Boolean);
            if (!items.length) return null;
            return <div key={name} className={styles.group}>
              <h2>{name}</h2>
              {items.map(item=>{
                const Icon=iconMap[item.iconName] || LayoutDashboard;
                return <Link href={item.href} key={item.href} aria-current={current?.href === item.href ? 'page' : undefined} onClick={closeOnMobile}>
                  <Icon className="w-4 h-4 shrink-0"/><span>{item.name}</span>
                </Link>;
              })}
            </div>;
          })}
          {isOwner && <Link href="/dashboard/settings" aria-current={pathname.startsWith('/dashboard/settings') ? 'page' : undefined} onClick={() => { if (window.innerWidth < 1024)
            setIsSidebarOpen(false); }}>
            <Settings size={16}/><span>Settings</span>
          </Link>}
        </nav>
      </aside>
      <div className={`${styles.content} ${isSidebarOpen ? styles.contentInset : ''}`}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <button type="button" className={styles.control} onClick={toggleSidebar} aria-label="Toggle navigation" aria-controls="work-navigation" aria-expanded={isSidebarOpen} title="Toggle navigation (Ctrl+B)">
              {isSidebarOpen ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}
            </button>
            <span>{pageName}</span>
          </div>
          <div className={styles.headerActions}>
            <button type="button" onClick={toggleFullWidth} aria-label="Toggle content width" title="Toggle content width" className={styles.desktopControl}>Width</button>
            <button type="button" onClick={toggleFullscreen} aria-label="Toggle fullscreen" className={styles.desktopControl}>
              {isFullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
            </button>
            <HeaderNav userEmail={userEmail} userName={userName} role={role} isOwner={isOwner}/>
          </div>
        </header>
        <main className={`${styles.main} ${isFullWidth ? styles.wide : ''}`}>{children}</main>
      </div>
    </div>);
}
