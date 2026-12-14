import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext, type AuthValue } from './AuthContext';
import { RequireRole } from './RequireRole';
import type { Role } from '../data/types';

function renderAt(path: string, role: Role | null, status: AuthValue['status'] = role ? 'signedIn' : 'signedOut') {
  const value: AuthValue = {
    status, endReason: null, profile: role ? { userId: 'u', username: 'u', name: 'U', role, active: true, permissions: role === 'manager' ? ['orders', 'menu'] : role === 'cashier' ? ['orders'] : [] } : null,
    signInOwner: async () => {}, signInPin: async () => {}, signOut: async () => {}, confirmPin: async () => {}, recheck: async () => {},
  };
  return render(
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<p>login screen</p>} />
          <Route path="/pos" element={<RequireRole screen="pos"><p>order screen</p></RequireRole>} />
          <Route path="/kitchen" element={<RequireRole screen="kitchen"><p>kitchen screen</p></RequireRole>} />
          <Route path="/menu" element={<RequireRole screen="menu"><p>menu admin</p></RequireRole>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('RequireRole', () => {
  it('sends a signed-out visitor to the login screen', () => {
    renderAt('/pos', null);
    expect(screen.getByText('login screen')).toBeInTheDocument();
  });
  it('sends a cashier away from menu admin to the order screen', () => {
    renderAt('/menu', 'cashier');
    expect(screen.getByText('order screen')).toBeInTheDocument();
    expect(screen.queryByText('menu admin')).toBeNull();
  });
  it('sends kitchen staff from the order screen to the kitchen list', () => {
    renderAt('/pos', 'kitchen');
    expect(screen.getByText('kitchen screen')).toBeInTheDocument();
  });
  it('lets a manager open menu admin', () => {
    renderAt('/menu', 'manager');
    expect(screen.getByText('menu admin')).toBeInTheDocument();
  });
  it('waits while the session is still loading', () => {
    renderAt('/pos', null, 'loading');
    expect(screen.getByRole('status')).toHaveTextContent('Checking sign-in');
  });
});
