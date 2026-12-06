// 把远程帧等比缩放后实际占用的区域算出来（mode=aspectFit 的留白处理）。
// box 是 image 组件在屏幕上的位置，形如 { left, top, width, height }。
function contain(imageWidth, imageHeight, box) {
  if (!imageWidth || !imageHeight || !box.width || !box.height) return null;
  const scale = Math.min(box.width / imageWidth, box.height / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width: width,
    height: height,
  };
}

// 屏幕坐标 -> 归一化 0..1 坐标；落在留白区返回 null。
function normalize(clientX, clientY, rect) {
  if (!rect) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}

// 两点位移换算成滚动刻度（手指向上滑 = 内容向下滚）。
function scrollTicks(deltaY) {
  const ticks = Math.round(Math.abs(deltaY) / 40);
  if (ticks < 1) return 0;
  return Math.min(ticks, 10) * (deltaY > 0 ? -1 : 1);
}

module.exports = { contain: contain, normalize: normalize, scrollTicks: scrollTicks };
