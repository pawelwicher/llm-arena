import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'models' },
  {
    path: 'models',
    title: 'Modele · Werdykt',
    loadComponent: () => import('./models/models-page').then((m) => m.ModelsPage),
  },
  {
    path: 'arena',
    title: 'Arena · Werdykt',
    loadComponent: () => import('./arena/arena-page').then((m) => m.ArenaPage),
  },
  { path: '**', redirectTo: 'models' },
];
