import { createRouter, createWebHistory } from 'vue-router'
import { session, restoreSession, tryResumeFromPersistedRefresh } from './services/auth'
import { rotatePersistedRefresh } from './api/client'
import LoginView from './views/LoginView.vue'
import ModuleSelectView from './views/pos/ModuleSelectView.vue'
import PosShellView from './views/pos/PosShellView.vue'
import PosPiso1View from './views/pos/PosPiso1View.vue'
import PosPiso2View from './views/pos/PosPiso2View.vue'
import PendingOrdersView from './views/pos/PendingOrdersView.vue'
import SettingsView from './views/admin/SettingsView.vue'
import CashDrawerView from './views/admin/CashDrawerView.vue'
import AdminDashboardView from './views/admin/AdminDashboardView.vue'
import ManageCatalogView from './views/admin/ManageCatalogView.vue'

/** Rutas protegidas del POS (mismo guard que /modules). */
const AUTH_ROUTES = new Set([
  'modules',
  'home',
  'admin-dashboard',
  'admin-catalogo',
  'admin-categorias',
  'admin-productos',
  'admin-usuarios',
  'admin-usuarios-crear',
  'admin-promociones',
  'admin-precio-aumento',
  'admin-resumen-caja',
  'admin-nomina',
  'ajustes-impresoras',
  'pos',
  'pos-piso1',
  'pos-piso2',
  'pos-ordenes',
  'pos-ajustes',
  'pos-caja',
])

const router = createRouter({
  history: createWebHistory(),
  routes: [
    // Fase 4: el selector de módulos es la raíz (réplica module_selection_screen).
    { path: '/', redirect: { name: 'modules' } },
    { path: '/login', name: 'login', component: LoginView },
    {
      // Selector de módulos réplica module_selection_screen.dart (Fase 4).
      path: '/modules',
      name: 'modules',
      component: ModuleSelectView,
    },
    {
      // HomeView antigua (Fase 2.5): conservada temporalmente, redirige al
      // selector réplica. NO borrada aún por si QA compara.
      path: '/home',
      name: 'home',
      redirect: { name: 'modules' },
    },
    {
      // Fase 5: hub admin réplica admin_dashboard_home.dart (standalone, sin rail)
      path: '/admin',
      name: 'admin-dashboard',
      component: AdminDashboardView,
    },
    {
      // Fase 6.1: Gestionar Catálogo réplica manage_catalog_screen.dart
      // (standalone, sin rail — CRUD de catalog_items/opciones del wizard).
      path: '/admin/catalogo',
      name: 'admin-catalogo',
      component: ManageCatalogView,
    },
    {
      // Fase 6.2: Catalogo de Categorías réplica create_categorias.dart
      // (standalone, sin rail — CRUD de categorías con scopes).
      path: '/admin/categorias',
      name: 'admin-categorias',
      component: () => import('./views/admin/ManageCategoriesView.vue'),
    },
    {
      // Fase 6.3: Editar Productos — builder de productos con grupos de
      // opciones (standalone, sin rail).
      path: '/admin/productos',
      name: 'admin-productos',
      component: () => import('./views/admin/ProductEditorView.vue'),
    },
    {
      // Fase 7 PARTE A: Crear Usuarios — réplica user_settings_screen.dart
      // (standalone, sin rail — alta de usuarios Rest con rol + estado).
      path: '/admin/usuarios/crear',
      name: 'admin-usuarios-crear',
      component: () => import('./views/admin/CreateUsersView.vue'),
    },
    {
      // Fase 7 PARTE B+C: Gestionar Usuarios — réplica manage_users_screen.dart
      // (standalone, sin rail — CRUD + búsqueda + pisos por usuario).
      path: '/admin/usuarios',
      name: 'admin-usuarios',
      component: () => import('./views/admin/ManageUsersView.vue'),
    },
    {
      // Fase admin M1: Crear Promociones — réplica create_promo.dart
      // (standalone, sin rail — CRUD de promociones con badge activa/inactiva).
      path: '/admin/promociones',
      name: 'admin-promociones',
      component: () => import('./views/admin/CreatePromotionsView.vue'),
    },
    {
      // Fase admin M2: Aumento de Precios — réplica price_increase_config_screen
      // (standalone, sin rail — upsert por alcance + lista de configs).
      path: '/admin/aumento-precios',
      name: 'admin-precio-aumento',
      component: () => import('./views/admin/PriceIncreaseView.vue'),
    },
    {
      // Fase admin M3: Resumen de Caja — réplica admin_summary_screen.dart
      // (standalone, sin rail — read-only por fecha + alcance).
      path: '/admin/resumen-caja',
      name: 'admin-resumen-caja',
      component: () => import('./views/admin/AdminSummaryView.vue'),
    },
    {
      // Fase admin M4: Crear Nómina — réplica create_nom.dart
      // (standalone, sin rail — form + historial de records).
      path: '/admin/nomina',
      name: 'admin-nomina',
      component: () => import('./views/admin/PayrollView.vue'),
    },
    {
      // Ronda Piso 1: Configuración de Impresora — réplica
      // printer_settings_screen.dart (principal + K1/K2 + áreas + keywords
      // + escaneo de red Tauri). Enrutable también desde Ajustes.
      path: '/ajustes/impresoras',
      name: 'ajustes-impresoras',
      component: () => import('./views/admin/PrintersView.vue'),
    },
    {
      // Piso 2 (modo restaurante) — plano de mesas. STANDALONE, sin rail ni
      // bottom nav: el legacy lo abre con Navigator.pushNamed('/floor-piso2'),
      // una pantalla propia con su AppBar, no como hijo del shell del POS.
      path: '/pos/piso2',
      name: 'pos-piso2',
      component: PosPiso2View,
    },
    {
      // Shell del POS (réplica desktop_home_layout): rail 80px + RouterView.
      // El rail es PERSISTENTE entre las 4 vistas (el carrito vive en Pinia
      // y NO se pierde al navegar, igual que el NavigationProvider Flutter).
      path: '/pos',
      name: 'pos',
      component: PosShellView,
      children: [
        { path: '', redirect: { name: 'pos-piso1' } },
        {
          // Vender (index 0 del rail) — Menú + panel de orden 290px.
          path: 'piso1',
          name: 'pos-piso1',
          component: PosPiso1View,
        },
        {
          // Órdenes (index 1) — réplica pending_orders_screen.dart.
          path: 'ordenes',
          name: 'pos-ordenes',
          component: PendingOrdersView,
        },
        {
          // Ajustes (index 2) — réplica settings.dart (2 ListTiles).
          path: 'ajustes',
          name: 'pos-ajustes',
          component: SettingsView,
        },
        {
          // Caja (index 3) — placeholder cash_drawer_screen (estado sin sesión).
          path: 'caja',
          name: 'pos-caja',
          component: CashDrawerView,
        },
      ],
    },
    // QA directa del panel de pendientes (compatibilidad ronda 1).
    {
      path: '/pos/piso1/pendientes',
      redirect: { name: 'pos-ordenes' },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  if (AUTH_ROUTES.has(to.name as string)) {
    // Sesión viva en memoria → pasar.
    if (session.accessToken != null) return true
    // Recarga (F5): la memoria está vacía pero el REFRESH TOKEN persiste en
    // localStorage → resume silencioso (rota contra /auth/refresh y sigue
    // en la vista pedida, SIN login). Solo si no hay refresh persistido (o
    // la rotación falla: usado/expirado) se cae al login con prefill.
    restoreSession()
    const resumed = await tryResumeFromPersistedRefresh(rotatePersistedRefresh)
    if (resumed) return true
    return { name: 'login' }
  }
  if (to.name === 'login' && session.accessToken != null) {
    return { name: 'modules' }
  }
  return true
})

export default router
