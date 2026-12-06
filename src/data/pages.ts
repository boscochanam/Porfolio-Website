import { sheet } from './cubing';
import msApplications from './ms-applications.json';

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
    slug: 'ms-applications',
    href: '/pages/ms-applications/',
    type: 'tracker',
    title: 'MS applications',
    short: 'Where I’m applying for a master’s in the US, Fall 2027, with deadlines and status',
    icon: 'calendar',
    updated: msApplications.asOf,
  },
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
