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
  {
    path: 'judge',
    title: 'Sędzia · Werdykt',
    loadComponent: () => import('./judge/judge-page').then((m) => m.JudgePage),
  },
  {
    path: 'experiments',
    title: 'Eksperymenty · Werdykt',
    loadComponent: () => import('./experiments/experiments-page').then((m) => m.ExperimentsPage),
  },
  { path: '**', redirectTo: 'models' },
];
