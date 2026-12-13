// The audit log in plain words, for the activity list.
const TEXT: Record<string, string> = {
  order_created: 'took an order', order_changed: 'changed an order', item_cancelled: 'cancelled an item', bill_created: 'made a bill', payment: 'took a payment',
  void: 'voided a bill', refund: 'refunded a bill', discount: 'gave a discount', day_closed: 'closed the day', price_change: 'changed a price', settings_change: 'changed the settings',
  shift_opened: 'opened a shift', shift_closed: 'closed a shift', shift_signed_off: 'signed off a shift', cash_out: 'took cash out of the till', expense: 'entered an expense',
  staff_payment: 'paid staff', employee_added: 'added an employee', employee_changed: 'changed an employee', attendance_marked: 'marked attendance', attendance_changed: 'changed attendance',
  goods_received: 'received goods', goods_receipt_cancelled: 'cancelled a delivery', purchase_ordered: 'ordered goods', purchase_order_changed: 'changed a purchase order',
  supplier_created: 'added a supplier', supplier_changed: 'changed a supplier', supplier_payment: 'paid a supplier', ingredient_created: 'added an ingredient', ingredient_changed: 'changed an ingredient',
  recipe_change: 'changed a recipe', stock_entry: 'changed stock', stock_loss: 'entered a loss', stock_counted: 'counted stock', stocktake_started: 'started a stocktake', stocktake_changed: 'finished a stocktake',
  permission_changed: 'changed a permission', till_added: 'added a till', till_changed: 'changed a till', station_added: 'added a kitchen station', station_changed: 'changed a kitchen station',
  cancel_ticket: 'printed a CANCEL ticket', kitchen_reprint: 'reprinted a kitchen ticket', owner_alert_seen: 'marked an alert as seen', user_created: 'created an account', user_updated: 'changed an account',
  user_activated: 'switched an account on', user_deactivated: 'switched an account off', pin_reset: 'reset a PIN', pin_changed: 'changed the own PIN', password_changed: 'changed the password',
  password_change_failed: 'tried to change the password', login_locked: 'was locked after wrong PINs', approval_locked: 'was locked after wrong approval PINs', approval_pin_set: 'set an approval PIN', setup_completed: 'set the system up',
};
/** Things an owner wants to notice in a long list. */
const LOUD = new Set(['void', 'refund', 'discount', 'item_cancelled', 'cash_out', 'price_change', 'permission_changed', 'login_locked', 'approval_locked', 'user_created', 'pin_reset', 'goods_receipt_cancelled', 'stock_entry']);

export const activityText = (action: string) => TEXT[action] ?? action.replace(/_/g, ' ');
export const isLoud = (action: string) => LOUD.has(action);
