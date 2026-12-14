// The logo contains the name; the name is written out only when the picture is missing.
import { useState } from 'react';
import { useBrand } from '../state/brand';

export function BrandLogo() {
  const brand = useBrand();
  const [missing, setMissing] = useState('');
  return missing === brand.logo ? <strong>{brand.name}</strong> : <img src={brand.logo} alt={brand.name} onError={() => setMissing(brand.logo)} />;
}
