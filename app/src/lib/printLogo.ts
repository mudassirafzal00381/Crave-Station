// The logo for white paper: black, because thermal printers know no colours and
// the light letters of the screen logo cannot be seen on paper. It is part of the
// page itself, so it prints without internet and in the desktop program.
import bundled from '../assets/logo-print.png?inline';
import type { Brand } from './brand';

export const printLogo = (b: Pick<Brand, 'logo'>): string => (b.logo.startsWith('https://') ? b.logo : bundled);
