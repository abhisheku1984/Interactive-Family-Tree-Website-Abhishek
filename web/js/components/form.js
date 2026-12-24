/**
 * Form primitives.
 *
 * Plain <form> elements with name attributes: values are read with FormData,
 * which keeps the update page simple and keyboard/screen-reader friendly.
 */
import { h } from '../ui.js';

export function field({ label, control, hint, error, required = false, wide = false }) {
  return h(
    'div',
    { class: `field${wide ? ' field--wide' : ''}` },
    h('label', {}, label, required ? h('span', { class: 'field-req', 'aria-hidden': 'true' }, ' *') : null),
    control,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
    error ? h('span', { class: 'field-error' }, error) : null,
  );
}

export function textInput({ name, value = '', placeholder = '', type = 'text', maxLength, required = false, autocomplete }) {
  return h('input', {
    class: 'input',
    type,
    name,
    value: value ?? '',
    placeholder,
    maxlength: maxLength ? String(maxLength) : undefined,
    required: required || undefined,
    autocomplete: autocomplete || 'off',
  });
}

export function textArea({ name, value = '', rows = 4, placeholder = '', maxLength }) {
  return h('textarea', {
    class: 'textarea',
    name,
    rows: String(rows),
    placeholder,
    maxlength: maxLength ? String(maxLength) : undefined,
    textContent: value ?? '',
  });
}

export function selectInput({ name, value = '', options = [], placeholder = null }) {
  const node = h('select', { class: 'select', name });
  if (placeholder) node.append(h('option', { value: '' }, placeholder));
  for (const option of options) {
    const { value: optionValue, label } = typeof option === 'string' ? { value: option, label: option } : option;
    node.append(h('option', { value: optionValue, selected: String(optionValue) === String(value || '') }, label));
  }
  return node;
}

export function checkbox({ name, checked = false, label, hint }) {
  return h(
    'label',
    { class: 'checkbox' },
    h('input', { type: 'checkbox', name, checked: checked || undefined }),
    h('span', {}, h('span', { class: 'checkbox__label' }, label), hint ? h('span', { class: 'field-hint' }, hint) : null),
  );
}

export function radioGroup({ name, value, options }) {
  return h(
    'div',
    { class: 'radio-group', role: 'radiogroup' },
    options.map((option) =>
      h(
        'label',
        { class: 'radio' },
        h('input', { type: 'radio', name, value: option.value, checked: String(option.value) === String(value || '') }),
        h(
          'span',
          {},
          h('span', { class: 'radio__label' }, option.label),
          option.hint ? h('span', { class: 'field-hint' }, option.hint) : null,
        ),
      ),
    ),
  );
}

export function formSection({ title, description, children }) {
  return h(
    'section',
    { class: 'form-section' },
    h('div', { class: 'form-section__head' }, h('h3', {}, title), description ? h('p', {}, description) : null),
    h('div', { class: 'form-grid' }, children),
  );
}
