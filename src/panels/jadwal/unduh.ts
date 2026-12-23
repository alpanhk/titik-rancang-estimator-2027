"use client";
import type { ScheduleFilter } from "@/domain/projectModel";
import type { Project } from "@/domain/types";
import { buildTimeScheduleXlsx } from "@/domain/xlsxSchedule";
import { unduh } from "@/panels/siklus/umum";

export function unduhTimeSchedule(p: Project, filter: ScheduleFilter = {}) {
  unduh(`Time Schedule - ${p.info.name}.xlsx`, buildTimeScheduleXlsx(p, filter).slice(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
