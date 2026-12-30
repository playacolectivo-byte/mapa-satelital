import { gradePixels, type Axis } from './celestun-pixels.ts';

let axes: Axis[];
self.onmessage = ({ data }) => {
  const { pixels, source, edition } = data;
  if (data.axes) axes = data.axes;
  gradePixels(pixels.data, source, edition, axes);
  self.postMessage(pixels, { transfer: [pixels.data.buffer] });
};
