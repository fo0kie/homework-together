import { chaoxingAdapter } from "./chaoxing.js";
import { icourse163Adapter } from "./icourse163.js";
import { createYuketangAdapter, rainRegions } from "./yuketang.js";
import { educoderAdapter } from "./educoder.js";
import { zhihuishuAdapter } from "./zhihuishu.js";
import { ptaAdapter } from "./pta.js";

export { rainRegions };

export function createAdapters(rainRegion, schoolId) {
  return [chaoxingAdapter, icourse163Adapter, createYuketangAdapter(rainRegion, schoolId), educoderAdapter, zhihuishuAdapter, ptaAdapter];
}
