import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { RequireRole } from './auth/RequireRole';
import { homeFor } from './lib/roles';
import { supabaseConfigured } from './lib/supabase';
import { AppShell } from './ui/AppShell';
import { Spinner } from './ui/Spinner';
import { Toasts } from './ui/Toasts';
import { LoginPage } from './pages/LoginPage';
import { TablesPage } from './pages/TablesPage';
import { OrderPage } from './pages/OrderPage';
import { KitchenPage } from './pages/KitchenPage';
import { BillingPage } from './pages/BillingPage';
import { BillPage } from './pages/BillPage';
import { BillDetailPage } from './pages/BillDetailPage';
import { BillsPage } from './pages/BillsPage';
import { ReceiptPage } from './pages/ReceiptPage';

// Back-office screens load on demand (smaller first load on cashier tablets).
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const MenuAdminPage = lazy(() => import('./pages/MenuAdminPage'));
const StockPage = lazy(() => import('./pages/StockPage'));
const PurchasesPage = lazy(() => import('./pages/PurchasesPage'));
const StocktakePage = lazy(() => import('./pages/StocktakePage'));
const LossesPage = lazy(() => import('./pages/LossesPage'));
const StaffPage = lazy(() => import('./pages/StaffPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

function Home() {
  const { status, profile } = useAuth();
  if (status === 'loading') return <Spinner />;
  return <Navigate to={profile ? homeFor(profile.role) : '/login'} replace />;
}

export function App() {
  if (!supabaseConfigured) {
    return (
      <div className="login-wrap"><div className="card login-card stack" role="alert">
        <h1>Setup needed</h1>
        <p>This build has no database settings. Set <code>CRAVE_SUPABASE_URL</code> and <code>CRAVE_SUPABASE_PUBLISHABLE_KEY</code> (Vercel → Project → Settings → Environment Variables) and redeploy.</p>
      </div></div>
    );
  }
  return (
    <>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<RequireRole><AppShell /></RequireRole>}>
            <Route path="/tables" element={<RequireRole screen="tables"><TablesPage /></RequireRole>} />
            <Route path="/order" element={<RequireRole screen="order"><OrderPage /></RequireRole>} />
            <Route path="/kitchen" element={<RequireRole screen="kitchen"><KitchenPage /></RequireRole>} />
            <Route path="/billing" element={<RequireRole screen="billing"><BillingPage /></RequireRole>} />
            <Route path="/billing/:billKey" element={<RequireRole screen="billing"><BillPage /></RequireRole>} />
            <Route path="/bills" element={<RequireRole screen="bills"><BillsPage /></RequireRole>} />
            <Route path="/bills/:billId" element={<RequireRole screen="bills"><BillDetailPage /></RequireRole>} />
            <Route path="/reports" element={<RequireRole screen="reports"><ReportsPage /></RequireRole>} />
            <Route path="/receipt/:billId" element={<RequireRole screen="billing"><ReceiptPage /></RequireRole>} />
            <Route path="/menu" element={<RequireRole screen="menu"><MenuAdminPage /></RequireRole>} />
            <Route path="/stock" element={<RequireRole screen="stock"><StockPage /></RequireRole>} />
            <Route path="/stock/purchases" element={<RequireRole screen="stock"><PurchasesPage /></RequireRole>} />
            <Route path="/stock/stocktake" element={<RequireRole screen="stock"><StocktakePage /></RequireRole>} />
            <Route path="/losses/:kind?" element={<RequireRole screen="losses"><LossesPage /></RequireRole>} />
            <Route path="/staff" element={<RequireRole screen="staff"><StaffPage /></RequireRole>} />
            <Route path="/settings" element={<RequireRole screen="settings"><SettingsPage /></RequireRole>} />
          </Route>
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
      <Toasts />
    </>
  );
}
