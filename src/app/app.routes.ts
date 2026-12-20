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
    path: 'suites',
    title: 'Zestawy · Werdykt',
    loadComponent: () => import('./suites/suites-page').then((m) => m.SuitesPage),
  },
  {
    path: 'history',
    title: 'Historia · Werdykt',
    loadComponent: () => import('./history/history-page').then((m) => m.HistoryPage),
  },
  {
    path: 'history/compare',
    title: 'Porównanie · Werdykt',
    loadComponent: () => import('./history/compare-page').then((m) => m.ComparePage),
  },
  {
    path: 'history/:id',
    title: 'Przebieg · Werdykt',
    loadComponent: () => import('./history/run-page').then((m) => m.RunPage),
  },
  {
    path: 'judge',
    title: 'Sędzia · Werdykt',
    loadComponent: () => import('./judge/judge-page').then((m) => m.JudgePage),
  },
  {
    path: 'ratings',
    title: 'Moje oceny · Werdykt',
    loadComponent: () => import('./ratings/ratings-page').then((m) => m.RatingsPage),
  },
  {
    path: 'lab',
    title: 'Laboratorium · Werdykt',
    loadComponent: () => import('./lab/lab-page').then((m) => m.LabPage),
  },
  {
    path: 'summary',
    title: 'Podsumowanie · Werdykt',
    loadComponent: () => import('./summary/summary-page').then((m) => m.SummaryPage),
  },
  { path: '**', redirectTo: 'models' },
];
