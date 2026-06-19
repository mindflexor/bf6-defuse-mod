import type { ModeContext } from '../state/mode-context.ts';
import { installModule } from './module-utils.ts';

export function installSchedulerModule(context: ModeContext): void {
    installModule(context, 'scheduler');
}
