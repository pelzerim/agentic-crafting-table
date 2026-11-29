import { bundledPackages as generated } from './packages.generated.ts';
import { withAdventPackage } from '../../../packages/core/advent/built-in.ts';

/** The bundled packages the app registers: the generated list, less any package a built-in switch leaves out. */
export const bundledPackages = withAdventPackage(generated);
