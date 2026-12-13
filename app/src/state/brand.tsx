// Brand context: build-time defaults first, then the live business_settings row.
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchBrandRow } from '../data/api';
import { useAuth } from '../auth/AuthContext';
import { applyBrandToDocument, buildDefaults, normalizeBrand, type Brand } from '../lib/brand';
import { dayRule } from '../data/outbox';

const defaults = buildDefaults();
const BrandContext = createContext<Brand>(defaults);

export function BrandProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const signedIn = status === 'signedIn';
  const q = useQuery({
    queryKey: ['brand', signedIn],
    queryFn: () => fetchBrandRow(signedIn),
    staleTime: 60_000,
    enabled: status === 'signedIn' || status === 'signedOut',
  });
  const brand = useMemo(() => (q.data ? normalizeBrand(q.data as Record<string, unknown>, defaults) : defaults), [q.data]);
  useEffect(() => {
    applyBrandToDocument(brand);
    if (signedIn) { dayRule.cutoff = brand.businessDayCutoffHour; dayRule.timezone = brand.timezone; }
  }, [brand, signedIn]);
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useBrand = () => useContext(BrandContext);
