<script setup lang="ts">
/**
 * PosPiso2View · Piso 2 (modo restaurante, sistema de mesas).
 *
 * Réplica del FloorPiso2Screen de CrazzyWings (floor_piso2_screen.dart) sobre
 * la API Rest: el piso 2 no es un POS, es un plano de mesas donde cada mesa
 * acumula cuentas hasta que caja las cobra.
 *
 * Dos modos, mismo componente:
 * - OPERACIÓN (default): el mesero toca una mesa; si tiene cuenta abierta se
 *   abre el panel de la cuenta; si está libre se ofrece abrirla.
 * - EDICIÓN: se acomodan las mesas del salón (arrastrar, redimensionar,
 *   agregar, borrar) y se guarda la distribución completa.
 *
 * Datos: GET/PUT /api/rest/floors/2/layout. El PUT devuelve el plano recargado
 * con los tableId reales, y esos ids REEMPLAZAN al estado local: si no, las
 * mesas nuevas seguirían mandándose con tableId null y se duplicarían en cada
 * guardado.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Armchair, ArrowLeft, CircleAlert, DoorOpen, Loader2, Pencil, Plus,
  Receipt, RefreshCw, Save, Trash2, Users, X,
} from 'lucide-vue-next'
import {
  getFloorLayout, getTableAccounts, saveFloorLayout, saveTableAccounts,
  updateTableStatus,
  type RestFloorLayout, type RestTable, type RestTableAccounts,
  type RestTableLayoutInput, type RestTableStatus,
} from '../../api/rest'
import { useToastStore } from '../../stores/toast'
import { useKeyboardStore } from '../../stores/keyboard'
import { session } from '../../services/auth'
import Piso2AccountsPanel from '../../components/pos/Piso2AccountsPanel.vue'
import Piso2OpenTableModal from '../../components/pos/Piso2OpenTableModal.vue'
import Piso2ProductMenu from '../../components/pos/Piso2ProductMenu.vue'

/** Piso 2 = modo restaurante (mismo hardcode que isRestaurantFloor del store). */
const FLOOR_ID = 2

/** Lienzo del plano en unidades de diseño (el backend guarda x/y libres). */
const CANVAS_W = 1200
const CANVAS_H = 700

const toast = useToastStore()
const router = useRouter()
const keyboard = useKeyboardStore()

/** Réplica goBack: canPop ? pop : pushReplacementNamed('/modules'). */
async function goBack(): Promise<void> {
  if (window.history.state?.back != null) {
    await router.back()
    return
  }
  await router.replace({ name: 'modules' })
}

const layout = ref<RestFloorLayout | null>(null)
const tables = ref<RestTable[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const editing = ref(false)
const selectedId = ref<number | null>(null)

/** Copia de trabajo del editor: se descarta al cancelar sin guardar. */
const draft = ref<RestTable[]>([])
let draftSeq = -1

// --- Piso 2 · cuentas por mesa ---------------------------------------------

/** Mesa cuya cuenta está abierta en el panel (null = panel cerrado). */
const openTableId = ref<number | null>(null)
const openAccounts = ref<RestTableAccounts | null>(null)
const accountsLoading = ref(false)

/** Mesa que se está abriendo en el wizard. */
const openingTable = ref<RestTable | null>(null)

/** Menú de productos abierto sobre la cuenta activa. */
const productMenuFor = ref<RestTableAccounts | null>(null)

/** Solo un admin puede editar una cuenta con pre-cuenta ya solicitada. */
const isAdmin = computed(() => session.role === 'RestAdmin' || session.role === 'SuperAdmin')

// En edición las mesas viven en el borrador: si se busca solo en `tables` el
// panel nunca resuelve la mesa seleccionada y queda en "Selecciona una mesa".
const selected = computed(() => {
  const list = editing.value ? draft.value : tables.value
  return list.find((t) => t.tableId === selectedId.value) ?? null
})

const counts = computed(() => ({
  total: tables.value.length,
  free: tables.value.filter((t) => t.status === 'available').length,
  busy: tables.value.filter((t) => t.status === 'occupied').length,
  reserved: tables.value.filter((t) => t.status === 'reserved').length,
}))

function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback
}

async function loadLayout(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const { status, data } = await getFloorLayout(FLOOR_ID)
    if (status === 404) {
      error.value = 'El piso 2 no existe para esta empresa.'
      tables.value = []
      return
    }
    layout.value = data
    tables.value = data.tables ?? []
    if (selectedId.value != null && !tables.value.some((t) => t.tableId === selectedId.value)) {
      selectedId.value = null
    }
  } catch (e) {
    error.value = messageOf(e, 'No se pudo cargar el plano del salón.')
  } finally {
    loading.value = false
  }
}

// ---------------------------------------------------------------------------
// Edición
// ---------------------------------------------------------------------------

function startEditing(): void {
  draft.value = tables.value.map((t) => ({ ...t }))
  editing.value = true
  selectedId.value = null
}

function cancelEditing(): void {
  editing.value = false
  draft.value = []
  selectedId.value = null
}

function addTable(): void {
  const n = draft.value.filter((t) => t.tableId < 0).length + 1
  const col = draft.value.length % 5
  const row = Math.floor(draft.value.length / 5)
  const table: RestTable = {
    // Id negativo local: distingue "nueva" (se manda null) de "existente".
    tableId: draftSeq--,
    name: `Mesa ${draft.value.length + 1 || n}`,
    status: 'available',
    capacity: 4,
    type: 'regular',
    waiterId: null,
    waiterName: null,
    x: 40 + col * 200,
    y: 40 + row * 160,
    width: 140,
    height: 100,
    rotation: 0,
    shape: 'rectangle',
    hasOpenSession: false,
    openTotal: null,
  }
  draft.value.push(table)
  selectedId.value = table.tableId
}

function removeSelected(): void {
  if (selectedId.value == null) return
  draft.value = draft.value.filter((t) => t.tableId !== selectedId.value)
  selectedId.value = null
}

async function saveChanges(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    const payload: RestTableLayoutInput[] = draft.value.map((t) => ({
      // Negativo = mesa nueva creada en el editor → el backend la inserta.
      tableId: t.tableId > 0 ? t.tableId : null,
      name: t.name.trim() || 'Mesa',
      status: t.status,
      capacity: t.capacity,
      type: t.type,
      waiterId: t.waiterId,
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      rotation: t.rotation,
      shape: t.shape,
    }))

    const { data } = await saveFloorLayout(FLOOR_ID, payload, true)
    // Los ids reales vienen del servidor: sin esto las nuevas se duplicarían.
    layout.value = data
    tables.value = data.tables ?? []
    editing.value = false
    draft.value = []
    toast.success('Distribución guardada')
  } catch (e) {
    toast.error(messageOf(e, 'No se pudo guardar la distribución.'))
  } finally {
    saving.value = false
  }
}

/**
 * Arrastre de mesas. Se guarda la escala del lienzo al empezar para que el
 * movimiento sea 1:1 aunque el plano esté escalado por CSS.
 */
let drag: {
  id: number
  startX: number
  startY: number
  ox: number
  oy: number
  scale: number
} | null = null

function onPointerDown(ev: PointerEvent, table: RestTable): void {
  if (!editing.value) return
  selectedId.value = table.tableId
  const target = ev.currentTarget as HTMLElement
  const canvas = target.closest('.p2-canvas') as HTMLElement | null
  if (!canvas) return
  drag = {
    id: table.tableId,
    startX: ev.clientX,
    startY: ev.clientY,
    ox: table.x,
    oy: table.y,
    // Unidades de diseño por pixel real del lienzo.
    scale: CANVAS_W / canvas.getBoundingClientRect().width,
  }
  target.setPointerCapture(ev.pointerId)
}

function onPointerMove(ev: PointerEvent): void {
  const d = drag
  if (!d) return
  const t = draft.value.find((x) => x.tableId === d.id)
  if (!t) return
  t.x = Math.max(0, Math.round(d.ox + (ev.clientX - d.startX) * d.scale))
  t.y = Math.max(0, Math.round(d.oy + (ev.clientY - d.startY) * d.scale))
}

function onPointerUp(): void {
  drag = null
}

// ---------------------------------------------------------------------------
// Operación
// ---------------------------------------------------------------------------

const activeTables = computed(() => (editing.value ? draft.value : tables.value))

async function onTableClick(table: RestTable): Promise<void> {
  if (editing.value) {
    selectedId.value = table.tableId
    return
  }
  selectedId.value = table.tableId

  // Mesa ocupada → se abre su panel de cuentas (el legacy hace lo mismo:
  // _showTableActions carga las cuentas y muestra el panel).
  if (table.hasOpenSession || table.status === 'occupied') {
    await loadTableAccounts(table.tableId)
    return
  }

  // Mesa libre → wizard de apertura, no panel de cuentas.
  openTableId.value = null
  openAccounts.value = null
}

/** Trae las cuentas de la mesa y abre el panel. */
async function loadTableAccounts(tableId: number): Promise<void> {
  accountsLoading.value = true
  try {
    const { status, data } = await getTableAccounts(tableId)
    if (status === 404) {
      toast.error('La mesa ya no existe.')
      openTableId.value = null
      openAccounts.value = null
      return
    }
    openAccounts.value = data
    openTableId.value = tableId
  } catch (e) {
    toast.error(messageOf(e, 'No se pudieron cargar las cuentas.'))
  } finally {
    accountsLoading.value = false
  }
}

/** Recarga el panel y el plano tras cualquier cambio de cuenta. */
async function refreshAfterAccountsChange(): Promise<void> {
  await loadLayout()
  if (openTableId.value != null) await loadTableAccounts(openTableId.value)
}

function startOpeningTable(table: RestTable): void {
  openingTable.value = table
}

async function onTableOpened(): Promise<void> {
  const table = openingTable.value
  openingTable.value = null
  // El wizard escribe en inputs: al cerrarse hay que soltar el teclado virtual
  // de desktop o queda flotando sobre el footer del panel de cuentas.
  keyboard.hide()
  keyboard.release()
  if (!table) return
  await loadLayout()
  await loadTableAccounts(table.tableId)
}

/** Agrega una línea a la cuenta activa y persiste el estado completo. */
async function onProductAdded(line: {
  productId: number
  productName: string
  quantity: number
  unitPrice: number
  selectedOptions: string[]
  notes: string | null
}): Promise<void> {
  const data = openAccounts.value
  if (!data) return

  // La cuenta activa la decide el panel; se replica la misma regla (la primera
  // si no hay ninguna marcada) para no depender de un id que ya no exista.
  const target = data.accounts.find((a) => a.status !== 'closed') ?? data.accounts[0]
  if (!target) {
    toast.error('La mesa no tiene cuentas abiertas.')
    return
  }

  const next = data.accounts.map((a) =>
    a.id !== target.id
      ? a
      : {
          ...a,
          items: [
            ...a.items,
            {
              id: randomId(),
              productId: line.productId,
              productName: line.productName,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              selectedOptions: line.selectedOptions,
              notes: line.notes,
              status: 'pending',
              orderSyncStatus: 'pending',
              totalPrice: line.quantity * line.unitPrice,
            },
          ],
        },
  )

  try {
    await saveTableAccounts(data.tableId, next)
    await refreshAfterAccountsChange()
  } catch (e) {
    toast.error(messageOf(e, 'No se pudo agregar el producto.'))
  }
}

/** Id local de 32 hex (mismo formato que el legacy). */
function randomId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function openProductMenu(): void {
  if (openAccounts.value) productMenuFor.value = openAccounts.value
}

/** Cerrar el menú de productos suelta el teclado virtual (tiene buscador). */
function closeProductMenu(): void {
  productMenuFor.value = null
  keyboard.hide()
  keyboard.release()
}

async function setStatus(table: RestTable, status: RestTableStatus): Promise<void> {
  if (table.tableId <= 0) return
  try {
    await updateTableStatus(FLOOR_ID, table.tableId, status)
    await loadLayout()
    toast.success(status === 'available' ? 'Mesa liberada' : 'Mesa ocupada')
  } catch (e) {
    toast.error(messageOf(e, 'No se pudo cambiar el estado de la mesa.'))
  }
}

function statusLabel(status: RestTableStatus): string {
  if (status === 'occupied') return 'Ocupada'
  if (status === 'reserved') return 'Reservada'
  return 'Libre'
}

/** Auto-refresh del plano (el legacy refresca cada 15 s). */
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  void loadLayout()
  timer = setInterval(() => {
    if (!editing.value && !loading.value && !saving.value) void loadLayout()
  }, 15000)
})

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="p2">
    <header class="p2-bar">
      <div class="p2-bar__left">
        <button
          type="button"
          class="p2-icon-btn"
          title="Regresar"
          aria-label="Regresar"
          @click="goBack"
        >
          <ArrowLeft :size="19" aria-hidden="true" />
        </button>
        <span class="p2-bar__icon"><DoorOpen :size="22" /></span>
        <div>
          <h1 class="p2-bar__title">{{ layout?.name || 'Piso 2' }}</h1>
          <p class="p2-bar__sub">
            {{ counts.total }} mesas · {{ counts.free }} libres ·
            {{ counts.busy }} ocupadas · {{ counts.reserved }} reservadas
          </p>
        </div>
      </div>
      <div class="p2-bar__actions">
        <button class="p2-btn" type="button" :disabled="loading" @click="loadLayout">
          <RefreshCw :size="16" :class="{ 'p2-spin': loading }" /> Actualizar
        </button>
        <template v-if="!editing">
          <button class="p2-btn p2-btn--primary" type="button" @click="startEditing">
            <Pencil :size="16" /> Editar distribución
          </button>
        </template>
        <template v-else>
          <button class="p2-btn" type="button" @click="addTable">
            <Plus :size="16" /> Mesa
          </button>
          <button
            class="p2-btn"
            type="button"
            :disabled="selectedId == null || selectedId > 0"
            @click="removeSelected"
          >
            <Trash2 :size="16" /> Quitar
          </button>
          <button class="p2-btn" type="button" :disabled="saving" @click="cancelEditing">
            <X :size="16" /> Cancelar
          </button>
          <button
            class="p2-btn p2-btn--primary"
            type="button"
            :disabled="saving"
            @click="saveChanges"
          >
            <Loader2 v-if="saving" :size="16" class="p2-spin" />
            <Save v-else :size="16" /> Guardar
          </button>
        </template>
      </div>
    </header>

    <div v-if="error" class="p2-error">
      <CircleAlert :size="20" />
      <span>{{ error }}</span>
      <button class="p2-btn" type="button" @click="loadLayout">Reintentar</button>
    </div>

    <div class="p2-body">
      <section class="p2-canvas-wrap">
        <div v-if="loading && activeTables.length === 0" class="p2-empty">
          <Loader2 :size="28" class="p2-spin" /> Cargando salón…
        </div>

        <div
          v-else-if="activeTables.length === 0"
          class="p2-empty"
        >
          <Armchair :size="34" />
          <p>El salón está vacío.</p>
          <p class="p2-empty__hint">
            Entra a «Editar distribución» para acomodar las mesas del piso 2.
          </p>
          <button class="p2-btn p2-btn--primary" type="button" @click="startEditing">
            <Pencil :size="16" /> Acomodar mesas
          </button>
        </div>

        <div
          v-else
          class="p2-canvas"
          :style="{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <button
            v-for="t in activeTables"
            :key="t.tableId"
            type="button"
            class="p2-table"
            :class="[
              `p2-table--${t.status}`,
              `p2-table--${t.shape}`,
              { 'p2-table--selected': selectedId === t.tableId },
              { 'p2-table--editing': editing },
            ]"
            :style="{
              left: `${(t.x / CANVAS_W) * 100}%`,
              top: `${(t.y / CANVAS_H) * 100}%`,
              width: `${(t.width / CANVAS_W) * 100}%`,
              height: `${(t.height / CANVAS_H) * 100}%`,
              transform: `rotate(${t.rotation}deg)`,
            }"
            :aria-label="`${t.name}, ${statusLabel(t.status)}`"
            @pointerdown="onPointerDown($event, t)"
            @click="onTableClick(t)"
          >
            <span class="p2-table__name">{{ t.name }}</span>
            <span class="p2-table__meta">
              <Users :size="12" /> {{ t.capacity }}
            </span>
            <span v-if="t.hasOpenSession && t.openTotal != null" class="p2-table__total">
              ${{ t.openTotal.toFixed(2) }}
            </span>
          </button>
        </div>
      </section>

      <aside v-if="!openAccounts" class="p2-panel">
        <template v-if="editing && selected">
          <h2 class="p2-panel__title">Mesa seleccionada</h2>
          <label class="p2-field">
            <span>Nombre</span>
            <input v-model="selected.name" type="text" maxlength="50" />
          </label>
          <label class="p2-field">
            <span>Capacidad</span>
            <input v-model.number="selected.capacity" type="number" min="1" max="100" />
          </label>
          <label class="p2-field">
            <span>Forma</span>
            <select v-model="selected.shape">
              <option value="rectangle">Rectángulo</option>
              <option value="circle">Círculo</option>
              <option value="booth">Banca</option>
              <option value="bar">Barra</option>
            </select>
          </label>
          <label class="p2-field">
            <span>Estado</span>
            <select v-model="selected.status">
              <option value="available">Libre</option>
              <option value="reserved">Reservada</option>
            </select>
          </label>
          <label class="p2-field">
            <span>Rotación: {{ selected.rotation }}°</span>
            <input v-model.number="selected.rotation" type="range" min="0" max="355" step="5" />
          </label>
        </template>

        <template v-else-if="!editing && selected">
          <h2 class="p2-panel__title">{{ selected.name }}</h2>
          <p class="p2-panel__status" :class="`p2-panel__status--${selected.status}`">
            {{ statusLabel(selected.status) }}
            <template v-if="selected.waiterName"> · {{ selected.waiterName }}</template>
          </p>
          <dl class="p2-data">
            <div><dt>Capacidad</dt><dd>{{ selected.capacity }} personas</dd></div>
            <div><dt>Cuenta</dt>
              <dd>
                <template v-if="selected.hasOpenSession">
                  ${{ (selected.openTotal ?? 0).toFixed(2) }}
                </template>
                <template v-else>Sin cuenta abierta</template>
              </dd>
            </div>
          </dl>
          <div class="p2-panel__buttons">
            <!-- Mesa libre: el flujo real es abrirla (wizard), no marcarla. -->
            <button
              v-if="selected.status !== 'occupied' && !selected.hasOpenSession"
              class="p2-btn p2-btn--primary"
              type="button"
              :disabled="accountsLoading"
              @click="startOpeningTable(selected)"
            >
              <DoorOpen :size="16" /> Abrir mesa
            </button>
            <button
              v-else
              class="p2-btn"
              type="button"
              :disabled="accountsLoading"
              @click="loadTableAccounts(selected.tableId)"
            >
              <Receipt :size="16" /> Ver cuenta
            </button>
            <button
              v-if="selected.status === 'available'"
              class="p2-btn"
              type="button"
              @click="setStatus(selected, 'reserved')"
            >
              Reservar
            </button>
          </div>
        </template>

        <template v-else>
          <div class="p2-hint">
            <Armchair :size="30" />
            <p>Selecciona una mesa</p>
            <p class="p2-hint__sub">
              Toca una mesa libre para abrirla, o una ocupada para ver su cuenta.
            </p>
          </div>
        </template>
      </aside>

      <!-- Cuentas de la mesa abierta (reemplaza el panel de detalle). -->
      <Piso2AccountsPanel
        v-if="openAccounts"
        :data="openAccounts"
        :is-admin="isAdmin"
        @refresh="refreshAfterAccountsChange"
        @close="openAccounts = null; openTableId = null; selectedId = null"
        @add-products="openProductMenu"
      />
    </div>

    <Piso2OpenTableModal
      v-if="openingTable"
      :table="openingTable"
      @close="openingTable = null"
      @opened="onTableOpened"
    />

    <Piso2ProductMenu
      v-if="productMenuFor"
      :table-name="productMenuFor.tableName"
      @close="closeProductMenu"
      @add="onProductAdded"
    />
  </div>
</template>

<style scoped>
.p2 {
  display: flex;
  flex-direction: column;
  /* Vista standalone (el legacy la abre como pantalla propia, no dentro del
     shell del POS): necesita altura de viewport por si sola. 100dvh con
     fallback 100vh para el WebView viejo del APK. */
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  background: var(--bg);
  color: var(--text);
}

.p2-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid #333;
  flex-wrap: wrap;
}
.p2-bar__left {
  display: flex;
  align-items: center;
  gap: 12px;
}
/* Mismo patrón que .ad-icon-btn (hub de Administración): círculo de 44px. */
.p2-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  flex: none;
  padding: 0;
  background: transparent;
  border: 1px solid var(--border-soft);
  border-radius: 999px;
  color: var(--text-2);
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease;
}
.p2-icon-btn:hover {
  color: var(--text);
  border-color: var(--text-2);
}
.p2-bar__icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: var(--primary-soft);
  color: var(--primary);
}
.p2-bar__title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
}
.p2-bar__sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-2);
}
.p2-bar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.p2-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  border-radius: 10px;
  border: 1px solid #3a3a3a;
  background: var(--card);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.p2-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}
.p2-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.p2-btn--primary {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}
.p2-btn--primary:hover:not(:disabled) {
  background: var(--primary-hover);
}

.p2-error {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 12px 20px 0;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--error-soft);
  color: var(--error);
  font-size: 13px;
}

.p2-body {
  display: flex;
  flex: 1;
  min-height: 0;
  gap: 16px;
  padding: 16px 20px 20px;
}

.p2-canvas-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.p2-canvas {
  position: relative;
  width: 100%;
  max-height: 100%;
  border-radius: 16px;
  background:
    linear-gradient(180deg, #1d1d1d, #161616);
  border: 1px solid #2e2e2e;
  overflow: hidden;
  touch-action: none;
}

.p2-table {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 6px;
  border-radius: 14px;
  border: 2px solid transparent;
  background: var(--card);
  color: var(--text);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  overflow: hidden;
}
.p2-table--rectangle { border-radius: 12px; }
.p2-table--circle { border-radius: 50%; }
.p2-table--booth { border-radius: 18px; }
.p2-table--bar { border-radius: 6px; }

.p2-table--available {
  background: color-mix(in srgb, #4caf50 18%, var(--card));
  border-color: #4caf50;
}
.p2-table--occupied {
  background: color-mix(in srgb, #ff7043 22%, var(--card));
  border-color: #ff7043;
}
.p2-table--reserved {
  background: color-mix(in srgb, #ffb74d 20%, var(--card));
  border-color: #ffb74d;
}

.p2-table--selected {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.p2-table--editing {
  cursor: grab;
}
.p2-table--editing:active {
  cursor: grabbing;
}

.p2-table__name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.p2-table__meta {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  color: var(--text-2);
  font-weight: 500;
}
.p2-table__total {
  font-size: 10px;
  color: var(--primary);
}

.p2-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px;
  color: var(--text-2);
  text-align: center;
}
.p2-empty__hint {
  font-size: 12px;
  color: var(--text-faint);
  max-width: 320px;
}

.p2-panel {
  width: 280px;
  flex: 0 0 280px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: 16px;
  background: var(--bg-surface);
  border: 1px solid #2e2e2e;
  overflow-y: auto;
}
.p2-panel__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.p2-panel__status {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}
.p2-panel__status--available { color: #66bb6a; }
.p2-panel__status--occupied { color: #ff7043; }
.p2-panel__status--reserved { color: #ffb74d; }

.p2-data {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}
.p2-data div {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.p2-data dt { color: var(--text-2); margin: 0; }
.p2-data dd { margin: 0; font-weight: 600; }

.p2-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}
.p2-field input,
.p2-field select {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #3a3a3a;
  background: var(--card);
  color: var(--text);
  font-size: 13px;
}

.p2-panel__buttons {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: auto;
}

.p2-hint {
  margin: auto;
  text-align: center;
  color: var(--text-faint);
  font-size: 12px;
}
.p2-hint__sub {
  max-width: 220px;
  margin: 4px auto 0;
}

.p2-spin {
  animation: p2-rotate 0.9s linear infinite;
}
@keyframes p2-rotate {
  to { transform: rotate(360deg); }
}

/* Phone: el panel deja de ser columna lateral y va debajo del plano. */
@media (max-width: 899px) {
  .p2-body {
    flex-direction: column;
    padding: 12px;
  }
  /* El plano es un lienzo fijo de 1200x700: escalarlo a 390px deja las mesas
     en ~45px y los nombres se cortan ("M..."). En su lugar se conserva un
     ancho legible y el plano se recorre con scroll en ambos ejes. */
  .p2-canvas-wrap {
    overflow: auto;
    align-items: flex-start;
    justify-content: flex-start;
    -webkit-overflow-scrolling: touch;
  }
  .p2-canvas {
    flex: 0 0 auto;
    width: 820px;
    max-height: none;
  }
  .p2-panel {
    width: auto;
    flex: 0 0 auto;
    max-height: 38vh;
    overflow-y: auto;
  }
  .p2-bar {
    padding: 12px;
  }
}
</style>
