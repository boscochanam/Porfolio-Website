import { sheet } from './cubing';

export type PageType = 'sheet' | 'read' | 'recipe' | 'toy' | 'tracker';

export interface HostedPage {
  slug: string;
  href: string;
  type: PageType;
  title: string;
  short: string;
  icon: string;
  art?: 'cubing';
  updated: string;
}

export const pageTypes: Record<PageType, string> = {
  sheet: 'Cheat sheet',
  read: 'Read',
  recipe: 'Recipe',
  toy: 'Web toy',
  tracker: 'Tracker',
};

export const pages: HostedPage[] = [
  {
    slug: '2-look-oll-pll',
    href: '/pages/cubing/',
    type: 'sheet',
    title: sheet.shortTitle,
    short: 'Rubik’s cube last layer in 16 algorithms, with a diagram for every case',
    icon: 'cube',
    art: 'cubing',
    updated: '2026-11-25',
  },
];
