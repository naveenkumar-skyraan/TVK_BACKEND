import mongoose from "mongoose";
import type { IResolvedAttendancePolicy, AttendanceScopeType } from "../interface/attendance.interface.js";
import { AttendancePolicyModel } from "../model/attendancePolicy.schema.js";
import { UserSchema } from "../model/user.schema.js";
import PanjaythModel from "../model/panjayath.schema.js";
import ConstituencyModel from "../model/constituency.schema.js";
import { DEFAULT_ATTENDANCE_POLICY } from "../helper/attendanceDay.js";
import { getIstDateKey, isValidDateKey } from "../helper/istDate.js";

const objectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);

const scopeSpecificity: Record<AttendanceScopeType, number> = {
  GLOBAL: 1,
  DISTRICT: 2,
  CONSTITUENCY: 3,
  PANJAYATH: 4,
  EMPLOYEE: 5,
};

export interface AttendancePolicyTimeline {
  resolve: (dateKey: string) => IResolvedAttendancePolicy;
  availablePolicies: IResolvedAttendancePolicy[];
}

const normalizePolicy = (policy: any): IResolvedAttendancePolicy => ({
  policyId: policy._id,
  scopeType: policy.scopeType,
  scopeKey: policy.scopeKey,
  effectiveFrom: policy.effectiveFrom,
  sundayOff: policy.sundayOff !== false,
  saturdayOffOccurrences: Array.isArray(policy.saturdayOffOccurrences)
    ? [...policy.saturdayOffOccurrences].filter((value: number) => Number.isInteger(value) && value >= 1 && value <= 5)
    : [1, 2, 3, 4, 5],
  shiftStartTime: policy.shiftStartTime || "09:00",
  shiftEndTime: policy.shiftEndTime || "21:00",
  priority: Number(policy.priority || 0),
});

/**
 * Resolves employee > panchayath > constituency > district > global policy.
 * If the employee belongs to multiple panchayaths and more than one policy
 * matches, higher priority wins; then the latest effectiveFrom; then scopeKey
 * provides a stable tie-break.
 */
export class AttendancePolicyService {
  async loadTimeline(employeeId: string, throughDateKey: string): Promise<AttendancePolicyTimeline> {
    const employeeObjectId = objectId(employeeId);
    const employee = await UserSchema.findById(employeeObjectId).select("panjaythIds").lean() as any;
    if (!employee) throw new Error("Employee record was not found while resolving attendance policy");

    const panchayathIds = Array.isArray(employee.panjaythIds)
      ? employee.panjaythIds.filter((id: any) => mongoose.isValidObjectId(id)).map((id: any) => String(id))
      : [];

    const panchayaths: any[] = panchayathIds.length
      ? (await PanjaythModel.find({ _id: { $in: panchayathIds.map(objectId) }, s_delete: { $ne: 1 } })
        .select("constituencyId").lean()) as any[]
      : [];
    const constituencyIds = [...new Set(panchayaths.map((item: any) => String(item.constituencyId)).filter(Boolean))];
    const constituencies: any[] = constituencyIds.length
      ? (await ConstituencyModel.find({ _id: { $in: constituencyIds.map(objectId) }, s_delete: { $ne: 1 } })
        .select("districtId").lean()) as any[]
      : [];
    const districtIds = [...new Set(constituencies.map((item: any) => String(item.districtId)).filter(Boolean))];

    const scopeEntries: Array<{ scopeType: AttendanceScopeType; scopeKey: string }> = [
      { scopeType: "EMPLOYEE", scopeKey: `EMPLOYEE:${employeeId}` },
      ...panchayathIds.map((id) => ({ scopeType: "PANJAYATH" as const, scopeKey: `PANJAYATH:${id}` })),
      ...constituencyIds.map((id) => ({ scopeType: "CONSTITUENCY" as const, scopeKey: `CONSTITUENCY:${id}` })),
      ...districtIds.map((id) => ({ scopeType: "DISTRICT" as const, scopeKey: `DISTRICT:${id}` })),
      { scopeType: "GLOBAL", scopeKey: "GLOBAL" },
    ];
    const scopeKeys = [...new Set(scopeEntries.map((entry) => entry.scopeKey))];

    const policies = await AttendancePolicyModel.find({
      scopeKey: { $in: scopeKeys },
      effectiveFrom: { $lte: throughDateKey },
    }).sort({ effectiveFrom: -1 }).lean() as any[];

    const normalized = policies.map(normalizePolicy);
    const byScope = new Map<string, IResolvedAttendancePolicy[]>();
    for (const policy of normalized) {
      const entries = byScope.get(policy.scopeKey) || [];
      entries.push(policy);
      byScope.set(policy.scopeKey, entries);
    }
    for (const entries of byScope.values()) {
      entries.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    }

    const scopeTypeByKey = new Map(scopeEntries.map((entry) => [entry.scopeKey, entry.scopeType]));
    const resolve = (dateKey: string): IResolvedAttendancePolicy => {
      const applicable: IResolvedAttendancePolicy[] = [];
      for (const scopeKey of scopeKeys) {
        const policy = (byScope.get(scopeKey) || []).find((item) => item.effectiveFrom <= dateKey);
        if (policy) applicable.push(policy);
      }

      applicable.sort((a, b) => {
        const specificityDifference = scopeSpecificity[b.scopeType] - scopeSpecificity[a.scopeType];
        if (specificityDifference) return specificityDifference;
        if (b.priority !== a.priority) return b.priority - a.priority;
        const effectiveDifference = b.effectiveFrom.localeCompare(a.effectiveFrom);
        if (effectiveDifference) return effectiveDifference;
        return a.scopeKey.localeCompare(b.scopeKey);
      });

      if (!applicable.length) return { ...DEFAULT_ATTENDANCE_POLICY, saturdayOffOccurrences: [...DEFAULT_ATTENDANCE_POLICY.saturdayOffOccurrences] };
      const selected = applicable[0];
      // Protect against a malformed policy row referencing a scope outside this employee's current scope.
      if (!scopeTypeByKey.has(selected.scopeKey)) return { ...DEFAULT_ATTENDANCE_POLICY };
      return { ...selected, saturdayOffOccurrences: [...selected.saturdayOffOccurrences] };
    };

    return {
      resolve,
      availablePolicies: normalized,
    };
  }

  async getPolicyForDate(employeeId: string, dateKey: string): Promise<IResolvedAttendancePolicy> {
    const timeline = await this.loadTimeline(employeeId, dateKey);
    return timeline.resolve(dateKey);
  }
}
