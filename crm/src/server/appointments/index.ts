export {
  availableSlots,
  type AvailabilityAppointment,
  type AvailabilityInput
} from './availability';
export {
  availabilityInputSchema,
  bookAppointment,
  listAppointments,
  updateAppointment,
  cancelAppointment,
  listAvailableSlots,
  type Appointment,
  type AvailabilityInput as BookingAvailabilityInput,
  type BookAppointmentInput
} from './service';
export { registerAppointmentSubscriber } from './events';
export {
  CAL_PREFIX,
  getCalendarProvider,
  pushAppointment,
  reconcileCalendar,
  registerCalendarReconcileWorker,
  registerCalendarSyncSubscribers,
  scheduleCalendarReconcile
} from './calendar-sync';
export {
  computeSlots,
  slotFits,
  type EngineInput,
  type EngineRule,
  type EngineException
} from './availability-engine';
export {
  ensureDefaultResource,
  listServiceSlots,
  slotQuerySchema,
  type ServiceSlot
} from './scheduling';
