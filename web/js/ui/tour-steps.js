// Une los textos del tutorial con los controles que señala cada paso.
import { TOUR } from './help-texts.js';

const find = (selector) => document.querySelector(selector);

/** tourSteps({ showTab(name), ensureSplit(), showPaint(), isFinishMode() }) -> step[] */
export function tourSteps({ showTab, ensureSplit, showPaint, isFinishMode }) {
  const control = (selector) => () => find(selector);
  const finish = () => find(isFinishMode() ? '[data-field="finish-panel"]' : '[data-map="spec"]');
  const places = {
    car: { target: control('[data-open-dialog="dlg-car"]'), sides: ['bottom'], align: 'start' },
    design: {
      target: control('#panel-design'),
      focus: () => find('.gallery-item[aria-pressed="true"]') ?? find('.gallery-item') ?? find('#tab-design'),
      sides: ['left'], align: 'center', enter: () => showTab('design'),
    },
    logo: { target: control('[data-tool="logo"]'), sides: ['right'], align: 'center' },
    number: { target: control('[data-tool="number"]'), sides: ['right'], align: 'center' },
    finish: {
      target: finish,
      focus: () => {
        const target = finish();
        return target.matches('button') ? target : target.querySelector('button') ?? target;
      },
      sides: ['left'], align: 'center', enter: () => showTab('layers'), leave: showPaint,
    },
    view: {
      target: control('#view-3d'), focus: control('#view-3d canvas'),
      sides: ['right'], align: 'center', enter: ensureSplit,
    },
    export: { target: control('[data-open-dialog="dlg-export"]'), sides: ['bottom'], align: 'end' },
  };
  return TOUR.map((step) => ({ ...step, ...places[step.id] }));
}
