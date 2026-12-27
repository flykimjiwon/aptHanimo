import { isLegacy } from "./legacy";

if (isLegacy(new URLSearchParams(location.search))) void import("./main");
else void import("./village/main");
