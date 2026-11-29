<script setup lang="ts">
/**
 * Piso2OpenTableModal · wizard de apertura de mesa (réplica del
 * FloorTableOrderDialog del legacy CrazyWings).
 *
 * Tres pasos: nombre del cliente → cantidad de personas → tipo de cuenta
 * (general o dividida hasta 4, con nombres opcionales). Al confirmar abre la
 * sesión en el backend, que crea las cuentas iniciales y marca la mesa ocupada.
 */
import { computed, ref } from 'vue'
import { Check, Loader2, Minus, Plus, Receipt, Users } from 'lucide-vue-next'
import { openTable, type RestTable } from '../../api/rest'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ table: RestTable }>()
const emit = defineEmits<{ close: []; opened: [] }>()

const toast = useToastStore()

const step = ref(0)
const customerName = ref('')
const personCount = ref(1)
const isDivided = ref(false)
const accountCount = ref(2)
const accountNames = ref<string[]>(['', '', '', ''])
const busy = ref(false)

/** Capacidad de la mesa; 4 si no viene (mismo default del legacy). */
const capacity = computed(() => (props.table.capacity > 0 ? props.table.capacity : 4))

/** Chips rápidos: hasta la capacidad, con tope de 10 botones. */
const quickOptions = computed(() => Math.min(capacity.value, 10))

const canAdvance = computed(() => {
  if (step.value === 0) return customerName.value.trim().length > 0
  return true
})

function pickPeople(n: number): void {
  personCount.value = Math.min(n, capacity.value)
}

function stepPerson(delta: number): void {
  const next = personCount.value + delta
  if (next >= 1 && next <= capacity.value) personCount.value = next
}

async function confirm(): Promise<void> {
  if (busy.value) return
  const name = customerName.value.trim()
  if (!name) return

  // La capacidad manda: si el usuario subió personas en un paso anterior y
  // luego cambió de mesa, no se abre con más comensales de los que caben.
  const people = Math.min(personCount.value, capacity.value)
  const split = isDivided.value ? accountCount.value : 1

  busy.value = true
  try {
    await openTable(props.table.tableId, {
      customerName: name,
      personCount: people,
      accountSplit: split,
      accountNames: isDivided.value
        ? accountNames.value.slice(0, split).map((n, i) => n.trim() || `Cuenta ${i + 1}`)
        : [name],
    })
    toast.success(`Mesa ${props.table.name} abierta`)
    emit('opened')
  } catch (e) {
    // 409 = otro mesero la abrió primero: mensaje distinto a un fallo de red.
    const msg = e instanceof Error && e.message ? e.message : ''
    toast.error(
      msg.toLowerCase().includes('sesión abierta') || msg.toLowerCase().includes('sesion abierta')
        ? 'Otro mesero acaba de abrir esta mesa.'
        : 'No se pudo abrir la mesa. Intenta de nuevo.',
    )
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="p2open" role="dialog" aria-modal="true">
    <div class="p2open__card">
      <header class="p2open__head">
        <h2>Abrir mesa {{ table.name }}</h2>
        <button type="button" class="p2open__x" aria-label="Cerrar" @click="emit('close')">✕</button>
      </header>

      <div class="p2open__body">
        <!-- Paso 1: nombre del cliente -->
        <template v-if="step === 0">
          <p class="p2open__label">Nombre del cliente</p>
          <label class="p2open__field">
            <Users :size="17" />
            <input
              v-model="customerName"
              type="text"
              maxlength="400"
              placeholder="Ingrese el nombre del cliente"
              autofocus
              @keyup.enter="canAdvance && (step = 1)"
            />
          </label>
        </template>

        <!-- Paso 2: cantidad de personas -->
        <template v-else-if="step === 1">
          <p class="p2open__label">¿Mesa para cuántas personas?</p>
          <p class="p2open__cap">Capacidad: {{ capacity }} personas</p>

          <div class="p2open__count">
            <span class="p2open__count-label">Personas</span>
            <strong>{{ personCount }}</strong>
          </div>

          <div class="p2open__chips">
            <button
              v-for="n in quickOptions"
              :key="n"
              type="button"
              class="p2open__chip"
              :class="{ 'p2open__chip--on': personCount === n }"
              @click="pickPeople(n)"
            >
              {{ n }}
            </button>
          </div>

          <div v-if="capacity > 10" class="p2open__steppers">
            <button type="button" :disabled="personCount <= 1" @click="stepPerson(-1)">
              <Minus :size="16" />
            </button>
            <button type="button" :disabled="personCount >= capacity" @click="stepPerson(1)">
              <Plus :size="16" />
            </button>
          </div>
        </template>

        <!-- Paso 3: tipo de cuenta -->
        <template v-else>
          <p class="p2open__label">Tipo de cuenta</p>

          <button
            type="button"
            class="p2open__type"
            :class="{ 'p2open__type--on': !isDivided }"
            @click="isDivided = false"
          >
            <Receipt :size="26" />
            <span>
              <strong>Orden general</strong>
              <small>Una sola cuenta</small>
            </span>
            <Check v-if="!isDivided" :size="18" />
          </button>

          <button
            type="button"
            class="p2open__type"
            :class="{ 'p2open__type--on': isDivided }"
            @click="isDivided = true"
          >
            <Users :size="26" />
            <span>
              <strong>Órdenes individuales</strong>
              <small>Cuentas divididas</small>
            </span>
            <Check v-if="isDivided" :size="18" />
          </button>

          <template v-if="isDivided">
            <p class="p2open__label p2open__label--sm">¿Cuántas cuentas?</p>
            <div class="p2open__chips">
              <button
                v-for="n in 4"
                :key="n"
                type="button"
                class="p2open__chip p2open__chip--wide"
                :class="{ 'p2open__chip--on': accountCount === n }"
                @click="accountCount = n"
              >
                {{ n }}
              </button>
            </div>

            <p class="p2open__label p2open__label--sm">Nombres de cuentas (opcional)</p>
            <input
              v-for="i in accountCount"
              :key="i"
              v-model="accountNames[i - 1]"
              type="text"
              class="p2open__input"
              :placeholder="`Cuenta ${i}`"
            />
          </template>
        </template>
      </div>

      <footer class="p2open__foot">
        <button
          type="button"
          class="p2open__back"
          @click="step > 0 ? step-- : emit('close')"
        >
          {{ step > 0 ? 'Atrás' : 'Cancelar' }}
        </button>
        <button
          type="button"
          class="p2open__next"
          :disabled="busy || !canAdvance"
          @click="step < 2 ? step++ : confirm()"
        >
          <Loader2 v-if="busy" :size="16" class="p2open__spin" />
          <span>{{ step < 2 ? 'Siguiente' : 'Abrir mesa' }}</span>
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.p2open {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.62);
}
.p2open__card {
  display: flex;
  flex-direction: column;
  width: min(460px, 100%);
  max-height: 90vh;
  border-radius: 14px;
  background: var(--bg-surface);
  border: 1px solid #3a3a3a;
  overflow: hidden;
}
.p2open__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid #333;
}
.p2open__head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.p2open__x {
  border: 0;
  background: transparent;
  color: var(--text-2);
  font-size: 16px;
  cursor: pointer;
}

.p2open__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 16px;
}
.p2open__label {
  margin: 0 0 12px;
  font-size: 14px;
  color: var(--text-2);
  text-align: center;
}
.p2open__label--sm {
  margin-top: 16px;
  font-size: 12px;
}
.p2open__field {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border: 2px solid #444;
  border-radius: 12px;
  background: #2b2b2b;
  color: var(--primary);
}
.p2open__field input {
  flex: 1;
  padding: 13px 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 15px;
  outline: none;
}
.p2open__field:focus-within { border-color: var(--primary); }

.p2open__cap {
  width: fit-content;
  margin: 0 auto 18px;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 12px;
  font-weight: 600;
}
.p2open__count {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 16px;
  margin-bottom: 14px;
  border-radius: 12px;
  background: #2b2b2b;
}
.p2open__count-label {
  font-size: 11px;
  color: var(--text-2);
}
.p2open__count strong {
  font-size: 42px;
  font-weight: 700;
  color: var(--primary);
  line-height: 1;
}
.p2open__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
}
.p2open__chip {
  width: 44px;
  height: 44px;
  border: 1px solid #4a4a4a;
  border-radius: 8px;
  background: #2b2b2b;
  color: var(--text-2);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
.p2open__chip--wide { width: 56px; }
.p2open__chip--on {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.p2open__steppers {
  display: flex;
  gap: 14px;
  justify-content: center;
  margin-top: 16px;
}
.p2open__steppers button {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border: 1px solid var(--primary);
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  cursor: pointer;
}
.p2open__steppers button:disabled {
  background: #2b2b2b;
  border-color: #4a4a4a;
  color: #777;
  cursor: not-allowed;
}
.p2open__input {
  width: 100%;
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px solid #4a4a4a;
  border-radius: 8px;
  background: #2b2b2b;
  color: var(--text);
  font-size: 13px;
}
.p2open__input:focus {
  outline: none;
  border-color: var(--primary);
}

.p2open__type {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 14px;
  margin-bottom: 10px;
  border: 2px solid #444;
  border-radius: 12px;
  background: #2b2b2b;
  color: var(--text-2);
  text-align: left;
  cursor: pointer;
}
.p2open__type span {
  display: flex;
  flex-direction: column;
  flex: 1;
}
.p2open__type strong { font-size: 13px; color: var(--text); }
.p2open__type small { font-size: 11px; color: var(--text-2); }
.p2open__type--on {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
}
.p2open__type--on strong { color: var(--primary); }

.p2open__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid #333;
}
.p2open__back {
  padding: 10px 14px;
  border: 0;
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  cursor: pointer;
}
.p2open__next {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 11px 22px;
  border: 0;
  border-radius: 9px;
  background: var(--primary);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.p2open__next:disabled { opacity: 0.45; cursor: not-allowed; }
.p2open__spin { animation: p2open-spin 0.9s linear infinite; }
@keyframes p2open-spin { to { transform: rotate(360deg); } }
</style>
