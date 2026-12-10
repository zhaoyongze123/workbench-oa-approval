import { createElement } from 'react';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { MotionRoot } from '../src/components/motion/MotionPrimitives';
import type { Preview } from '@storybook/react-vite';
import '../src/index.css';

const preview: Preview = {
  decorators: [(Story) => createElement(MotionRoot, { children: createElement(TooltipProvider, { children: createElement(Story) }) })],
  parameters: {
    layout: 'centered',
  },
};

export default preview;
