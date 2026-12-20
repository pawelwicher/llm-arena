import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'models' },
  {
    path: 'models',
    title: 'Modele · Werdykt',
    loadComponent: () => import('./models/models-page').then((m) => m.ModelsPage),
  },
  { path: '**', redirectTo: 'models' },
];
