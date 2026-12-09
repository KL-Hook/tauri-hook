export function youtubeVideoId(value: string): string | undefined {
  const url = new URL(value);
  const host = url.hostname.replace(/^(www\.|m\.)/, "");
  const [, kind, pathId] = url.pathname.split("/");
  const id = host === "youtu.be" ? kind
    : host === "youtube.com" || host === "youtube-nocookie.com"
      ? kind === "watch" ? url.searchParams.get("v") : ["shorts", "live", "embed"].includes(kind) ? pathId : null
      : null;
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

export function youtubeCovers(value: string): string[] {
  const id = youtubeVideoId(value);
  if (!id) return [];
  return ["hqdefault", "mqdefault", "default"].map((quality) => `https://i.ytimg.com/vi/${id}/${quality}.jpg`);
}

export function effectiveQuality(requested: string | undefined, heights: number[] | undefined, selectedHeight?: number): string | undefined {
  if (!requested || !heights?.length) return requested;
  if (selectedHeight !== undefined && heights.includes(selectedHeight)) return `${selectedHeight}p`;
  const target = Number(requested.slice(0, -1));
  const height = requested === "best" || !Number.isFinite(target)
    ? Math.max(...heights)
    : heights.reduce((closest, candidate) => {
      const distance = Math.abs(candidate - target);
      const closestDistance = Math.abs(closest - target);
      return distance < closestDistance || (distance === closestDistance && candidate < closest)
        ? candidate : closest;
    });
  return `${height}p`;
}

export function completedResolution(outputHeight?: number): string | undefined {
  return outputHeight ? `${outputHeight}p` : undefined;
}
