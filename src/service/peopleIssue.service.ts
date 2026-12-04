import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import membersSchema from "../model/members.schema.js";
import { UserSchema } from "../model/user.schema.js";
import panjayathSchema from "../model/panjayath.schema.js";
import villageSchema from "../model/village.schema.js";
import { WardSchema } from "../model/ward.schema.js";
import districtSchema from "../model/district.schema.js";
import constituencySchema from "../model/constituency.schema.js";
import { PeopleIssueModel } from "../model/peopleIssue.schema.js";
import { PeopleIssueProblemTypeModel } from "../model/peopleIssueProblemType.schema.js";
import { getIstDateKey, isValidDateKey } from "../helper/istDate.js";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";

const success = (message: string, data: any = []): any => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});

const failure = (message: string, data: any = []): any => ({
  status: 0,
  message,
  data: Array.isArray(data) ? data : [data],
});

const validObjectId = (value: unknown): value is string =>
  typeof value === "string" && mongoose.Types.ObjectId.isValid(value);

const objectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const uploadRoot = path.resolve(process.cwd(), "private_uploads", "people_issues");

const getFiles = (files: Express.Multer.File[] | Record<string, Express.Multer.File[]> = {}): Express.Multer.File[] => {
  if (Array.isArray(files)) return files;
  return Object.values(files || {}).flat();
};

export const removePeopleIssueUploads = (
  files: Express.Multer.File[] | Record<string, Express.Multer.File[]> = {}
): void => {
  for (const file of getFiles(files)) {
    try {
      if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    } catch (error) {
      
    }
  }
};



const calculateAge = (dateOfBirth: unknown): number | undefined => {
  const timestamp = Number(dateOfBirth);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return undefined;
  const birthDate = new Date(timestamp);
  if (Number.isNaN(birthDate.getTime())) return undefined;
  const istParts = (value: Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(value);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
  };
  const today = istParts(new Date());
  const birthday = istParts(birthDate);
  let age = today.year - birthday.year;
  if (today.month < birthday.month || (today.month === birthday.month && today.day < birthday.day)) age--;
  return age >= 0 && age <= 125 ? age : undefined;
};

const uniqueIds = (values: any[]): string[] =>
  [...new Set(values.filter(Boolean).map((value) => String(value)).filter(validObjectId))];

const loadGeographyMaps = async (members: any[]) => {
  const districtIds = uniqueIds(members.map((member) => member.distictId));
  const constituencyIds = uniqueIds(members.map((member) => member.assemblyConstituencyId));
  const panjaythIds = uniqueIds(members.map((member) => member.panjaythId));
  const villageIds = uniqueIds(members.map((member) => member.villageId));
  const wardIds = uniqueIds(members.map((member) => member.wardId));

  const [districts, constituencies, panjayths, villages, wards] = await Promise.all([
    districtIds.length ? districtSchema.find({ _id: { $in: districtIds.map(objectId) } }).select("name").lean() : [],
    constituencyIds.length ? constituencySchema.find({ _id: { $in: constituencyIds.map(objectId) } }).select("name").lean() : [],
    panjaythIds.length ? panjayathSchema.find({ _id: { $in: panjaythIds.map(objectId) } }).select("name").lean() : [],
    villageIds.length ? villageSchema.find({ _id: { $in: villageIds.map(objectId) } }).select("name").lean() : [],
    wardIds.length ? WardSchema.find({ _id: { $in: wardIds.map(objectId) } }).select("name").lean() : [],
  ]);

  const toMap = (rows: any[]) => new Map(rows.map((row: any) => [String(row._id), row.name]));
  return {
    districts: toMap(districts as any[]),
    constituencies: toMap(constituencies as any[]),
    panjayths: toMap(panjayths as any[]),
    villages: toMap(villages as any[]),
    wards: toMap(wards as any[]),
  };
};

const mapMember = (member: any, geography: any) => ({
  _id: member._id,
  voterId: member.voterId || "",
  fullName: member.fullName || "",
  fatherName: member.fatherName || "",
  age: calculateAge(member.dateOfBirth) ?? null,
  gender: member.gender || "",
  profilepic: member.profilepic || "",
  district: geography.districts.get(String(member.distictId)) || "",
  constituency: geography.constituencies.get(String(member.assemblyConstituencyId)) || "",
  panjayth: geography.panjayths.get(String(member.panjaythId)) || "",
  village: geography.villages.get(String(member.villageId)) || "",
  ward: geography.wards.get(String(member.wardId)) || "",
});

const getPersonData = async (memberId: string, allowedPanjaythIds: mongoose.Types.ObjectId[]) => {
  if (!validObjectId(memberId)) throw new Error("A valid memberId is required for By People issues");
  const member = await membersSchema.findOne({
    _id: objectId(memberId),
    s_delete: { $ne: 1 },
    panjaythId: { $in: allowedPanjaythIds },
  }).lean();
  if (!member) throw new Error("Selected person was not found, is inactive, or is outside your assigned Panchayaths");
  const geography = await loadGeographyMaps([member]);
  const personSnapshot = mapMember(member, geography);
  return {
    memberId: member._id,
    personSnapshot,
    panjaythId: member.panjaythId,
    villageId: member.villageId,
    wardId: member.wardId,
  };
};

const getAssignedPanjayths = async (userId: string): Promise<mongoose.Types.ObjectId[]> => {
  const user = await UserSchema.findById(userId).select("role s_delete panjaythIds").lean();
  if (!user || user.role !== "User" || Number(user.s_delete) === 1) {
    throw new Error("An active TVK user account is required");
  }
  const assignedIds = (user.panjaythIds || [])
    .filter((id: any) => mongoose.Types.ObjectId.isValid(String(id)))
    .map((id: any) => objectId(String(id)));
  if (!assignedIds.length) return [];
  const activePanjayths = await panjayathSchema.find({
    _id: { $in: assignedIds },
    s_delete: { $ne: 1 },
  }).select("_id").lean();
  return activePanjayths.map((item: any) => objectId(String(item._id)));
};

const mediaUrl = (media: any, mediaBasePath = "/people-issues/media"): string =>
  `${getApiBaseUrl()}${mediaBasePath}/${encodeURIComponent(media.mediaId)}`;

const normalizeProblemType = (value: string): string =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const sanitizeMedia = (media: any, mediaBasePath = "/people-issues/media") => media ? ({
  mediaId: media.mediaId,
  originalName: media.originalName,
  mimeType: media.mimeType,
  sizeBytes: media.sizeBytes,
  mediaUrl: mediaUrl(media, mediaBasePath),
}) : null;

const sanitizeIssue = (issue: any, detail = false, mediaBasePath = "/people-issues/media") => {
  const item = typeof issue?.toObject === "function" ? issue.toObject() : issue;
  const images = (item.images || []).map((media: any) => sanitizeMedia(media, mediaBasePath));
  const base: any = {
    _id: item._id,
    dateKey: item.dateKey,
    problemType: item.problemType,
    description: detail ? item.description : item.description.slice(0, 180),
    problemFor: item.problemFor,
    panjaythId: item.panjaythId || undefined,
    villageId: item.villageId || undefined,
    wardId: item.wardId || undefined,
    panjaythSnapshot: item.panjaythSnapshot || undefined,
    villageSnapshot: item.villageSnapshot || undefined,
    wardSnapshot: item.wardSnapshot || undefined,
    targetName: item.problemFor === "By People"
      ? (item.personSnapshot?.fullName || "")
      : item.problemFor === "Ward"
        ? (item.wardSnapshot || "")
        : item.problemFor === "Village"
          ? (item.villageSnapshot || "")
          : (item.panjaythSnapshot || ""),
    memberId: item.memberId || undefined,
    personSnapshot: item.personSnapshot || undefined,
    images: detail ? images : images.slice(0, 1),
    imageThumbnail: images[0]?.mediaUrl || null,
    video: (item.video || []).map((media: any) => sanitizeMedia(media, mediaBasePath)),
    audio: (item.audio || []).map((media: any) => sanitizeMedia(media, mediaBasePath)),
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
  if (!detail) {
    base.mediaCounts = {
      images: images.length,
      video: (item.video || []).length,
      audio: (item.audio || []).length,
    };
    delete base.video;
    delete base.audio;
    delete base.personSnapshot;
  }
  return base;
};

const getUploadedFiles = (files: any, field: string): Express.Multer.File[] => {
  // uploadPeopleIssueMedia uses multer.any(), which supplies a flat array of files.
  // Keep object-shaped support as a defensive fallback for alternate middleware.
  if (Array.isArray(files)) {
    return files.filter((file: Express.Multer.File) => file.fieldname === field);
  }
  return Array.isArray(files?.[field]) ? files[field] as Express.Multer.File[] : [];
};

const resolveMediaMimeType = (file: Express.Multer.File): string => {
  if (file.mimetype !== "application/octet-stream") return file.mimetype;
  const extension = path.extname(file.originalname).toLowerCase();
  const audioMimeByExtension: Record<string, string> = {
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac",
    ".wav": "audio/wav", ".ogg": "audio/ogg", ".webm": "audio/webm",
    ".3gp": "audio/3gpp", ".amr": "audio/amr",
  };
  return audioMimeByExtension[extension] || file.mimetype;
};

const makeMedia = (file: Express.Multer.File) => ({
  mediaId: randomUUID(),
  originalName: path.basename(file.originalname).slice(0, 255),
  storedName: path.basename(file.filename),
  mimeType: resolveMediaMimeType(file),
  sizeBytes: file.size,
});

export class PeopleIssueService {
  async problemTypes(cursor?: string): Promise<any> {
    try {
      const limit = 10;
      const query: any = { isActive: true };
      if (cursor) {
        const decoded = decodeListCursor(cursor);
        if (!decoded || !Number.isInteger(Number(decoded.sortOrder)) || typeof decoded.name !== "string" || !validObjectId(decoded._id)) {
          return failure("Invalid problem type cursor");
        }
        const cursorId = objectId(decoded._id);
        query.$or = [
          { sortOrder: { $gt: Number(decoded.sortOrder) } },
          { sortOrder: Number(decoded.sortOrder), name: { $gt: decoded.name } },
          { sortOrder: Number(decoded.sortOrder), name: decoded.name, _id: { $gt: cursorId } },
        ];
      }
      const records = await PeopleIssueProblemTypeModel.find(query)
        .select("_id name sortOrder")
        .sort({ sortOrder: 1, name: 1, _id: 1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = records.length > limit;
      const items = hasNextPage ? records.slice(0, limit) : records;
      const last = items[items.length - 1] as any;
      const nextCursor = hasNextPage && last
        ? encodeListCursor({ sortOrder: last.sortOrder, name: last.name, _id: String(last._id) })
        : null;
      return success("People Issue problem types fetched successfully", {
        options: items.map((item: any) => ({ _id: item._id, value: item.name, label: item.name })),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch People Issue problem types", [error.message]);
    }
  }

  async adminCreateProblemType(adminId: string, input: any = {}): Promise<any> {
    try {
      const name = String(input.name || "").trim().replace(/\s+/g, " ");
      if (!name) return failure("Problem type name is required");
      if (name.length > 100) return failure("Problem type name must not exceed 100 characters");
      const normalizedName = normalizeProblemType(name);
      const existing = await PeopleIssueProblemTypeModel.findOne({ normalizedName }).select("_id").lean();
      if (existing) return failure("A problem type with this name already exists");

      if (input.isActive !== undefined && typeof input.isActive !== "boolean") {
        return failure("isActive must be true or false");
      }
      let sortOrderValue: number;
      if (input.sortOrder === undefined) {
        const lastType = await PeopleIssueProblemTypeModel.findOne().sort({ sortOrder: -1 }).select("sortOrder").lean();
        sortOrderValue = Number(lastType?.sortOrder || 0) + 10;
      } else {
        sortOrderValue = Number(input.sortOrder);
      }
      if (!Number.isInteger(sortOrderValue) || sortOrderValue < 0) {
        return failure("sortOrder must be a non-negative integer");
      }

      const created = await PeopleIssueProblemTypeModel.create({
        name,
        normalizedName,
        isActive: input.isActive === undefined ? true : input.isActive,
        sortOrder: sortOrderValue,
        createdBy: objectId(adminId),
        updatedBy: objectId(adminId),
      });
      return success("People Issue problem type created successfully", created.toObject());
    } catch (error: any) {
      if (error?.code === 11000) return failure("A problem type with this name already exists");
      return failure("Unable to create People Issue problem type", [error.message]);
    }
  }

  async adminListProblemTypes(input: any = {}): Promise<any> {
    try {
      const page = Math.max(1, Math.floor(Number(input.page) || 1));
      const limit = Math.min(100, Math.max(1, Math.floor(Number(input.limit) || 10)));
      const query: any = {};
      if (input.includeInactive === false || String(input.includeInactive).toLowerCase() === "false") {
        query.isActive = true;
      }
      const search = String(input.search || "").trim();
      if (search) query.name = { $regex: escapeRegex(search), $options: "i" };

      const [problemTypes, total] = await Promise.all([
        PeopleIssueProblemTypeModel.find(query)
          .select("_id name isActive sortOrder created_at updated_at")
          .sort({ sortOrder: 1, name: 1, _id: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        PeopleIssueProblemTypeModel.countDocuments(query),
      ]);
      return success("People Issue problem types fetched successfully", {
        problemTypes,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (error: any) {
      return failure("Unable to fetch People Issue problem types", [error.message]);
    }
  }

  async adminUpdateProblemType(adminId: string, input: any = {}): Promise<any> {
    try {
      const problemTypeId = String(input.problemTypeId || "").trim();
      if (!validObjectId(problemTypeId)) return failure("A valid problemTypeId is required");
      const type = await PeopleIssueProblemTypeModel.findById(problemTypeId);
      if (!type) return failure("Problem type was not found");
      if (input.name === undefined && input.isActive === undefined && input.sortOrder === undefined) {
        return failure("Provide at least one field to update: name, isActive or sortOrder");
      }

      if (input.name !== undefined) {
        const name = String(input.name || "").trim().replace(/\s+/g, " ");
        if (!name) return failure("Problem type name cannot be empty");
        if (name.length > 100) return failure("Problem type name must not exceed 100 characters");
        const normalizedName = normalizeProblemType(name);
        const duplicate = await PeopleIssueProblemTypeModel.findOne({
          normalizedName,
          _id: { $ne: type._id },
        }).select("_id").lean();
        if (duplicate) return failure("A problem type with this name already exists");
        type.name = name;
        type.normalizedName = normalizedName;
      }

      if (input.isActive !== undefined) {
        if (typeof input.isActive !== "boolean") return failure("isActive must be true or false");
        type.isActive = input.isActive;
      }
      if (input.sortOrder !== undefined) {
        const sortOrder = Number(input.sortOrder);
        if (!Number.isInteger(sortOrder) || sortOrder < 0) {
          return failure("sortOrder must be a non-negative integer");
        }
        type.sortOrder = sortOrder;
      }
      type.updatedBy = objectId(adminId);
      await type.save();
      return success("People Issue problem type updated successfully", type.toObject());
    } catch (error: any) {
      if (error?.code === 11000) return failure("A problem type with this name already exists");
      return failure("Unable to update People Issue problem type", [error.message]);
    }
  }

  async adminDeleteProblemType(adminId: string, input: any = {}): Promise<any> {
    try {
      const problemTypeId = String(input.problemTypeId || "").trim();
      if (!validObjectId(problemTypeId)) return failure("A valid problemTypeId is required");
      const type = await PeopleIssueProblemTypeModel.findById(problemTypeId);
      if (!type) return failure("Problem type was not found");
      type.isActive = false;
      type.updatedBy = objectId(adminId);
      await type.save();
      return success("People Issue problem type deactivated successfully", {
        _id: type._id,
        name: type.name,
        isActive: type.isActive,
      });
    } catch (error: any) {
      return failure("Unable to deactivate People Issue problem type", [error.message]);
    }
  }

  async memberSearch(userId: string, input: any = {}): Promise<any> {
    try {
      const voterId = String(input.voterId ?? input.search ?? "").trim();
      if (voterId.length < 2) return failure("Enter at least 2 characters of the Voter ID");
      if (voterId.length > 40) return failure("Voter ID search must not exceed 40 characters");
      const allowedPanjaythIds = await getAssignedPanjayths(userId);
      const limit = 10;
      if (!allowedPanjaythIds.length) {
        return success("Matching members fetched successfully", { members: [], pagination: { limit, nextCursor: null, hasNextPage: false } });
      }
      const query: any = {
        voterId: { $regex: `^${escapeRegex(voterId)}`, $options: "i" },
        panjaythId: { $in: allowedPanjaythIds },
        s_delete: { $ne: 1 },
      };
      if (input.cursor) {
        const decoded = decodeListCursor(input.cursor);
        if (!decoded || typeof decoded.voterId !== "string" || !validObjectId(decoded._id)) return failure("Invalid member search cursor");
        query.$and = [{ $or: [
          { voterId: { $gt: decoded.voterId } },
          { voterId: decoded.voterId, _id: { $gt: objectId(decoded._id) } },
        ] }];
      }
      const members = await membersSchema.find(query)
        .select("voterId fullName fatherName dateOfBirth gender profilepic distictId assemblyConstituencyId panjaythId villageId wardId")
        .sort({ voterId: 1, _id: 1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = members.length > limit;
      const items = hasNextPage ? members.slice(0, limit) : members;
      const geography = await loadGeographyMaps(items);
      const last: any = items[items.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ voterId: last.voterId, _id: String(last._id) }) : null;
      return success("Matching members fetched successfully", {
        members: items.map((member: any) => mapMember(member, geography)),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to search members", [error.message]);
    }
  }

  async geographyOptions(userId: string, input: any = {}): Promise<any> {
    try {
      const allowedPanjaythIds = await getAssignedPanjayths(userId);
      const limit = 10;
      const search = String(input.search || "").trim();
      const nameFilter = search ? { name: { $regex: escapeRegex(search), $options: "i" } } : {};
      const panjaythId = String(input.panjaythId || "").trim();
      const villageId = String(input.villageId || "").trim();
      const cursor = input.cursor ? decodeListCursor(input.cursor) : null;
      if (input.cursor && (!cursor || typeof cursor.name !== "string" || !validObjectId(cursor._id))) return failure("Invalid geography cursor");
      const applyCursor = (query: any) => {
        if (cursor) query.$and = [{ $or: [
          { name: { $gt: cursor.name } },
          { name: cursor.name, _id: { $gt: objectId(cursor._id) } },
        ] }];
        return query;
      };
      const paginate = async (model: any, query: any, projection: string, level: string, parentKey?: string) => {
        const records = await model.find(applyCursor(query)).select(projection).sort({ name: 1, _id: 1 }).limit(limit + 1).lean();
        const hasNextPage = records.length > limit;
        const items = hasNextPage ? records.slice(0, limit) : records;
        const last: any = items[items.length - 1];
        const nextCursor = hasNextPage && last ? encodeListCursor({ name: last.name, _id: String(last._id) }) : null;
        return success(`${level} options fetched successfully`, {
          level,
          options: items.map((item: any) => ({ _id: item._id, name: item.name, ...(parentKey ? { [parentKey]: item[parentKey] } : {}) })),
          pagination: { limit, nextCursor, hasNextPage },
        });
      };
      if (!panjaythId) {
        if (villageId) return failure("Provide panjaythId before villageId");
        return paginate(panjayathSchema, { _id: { $in: allowedPanjaythIds }, s_delete: { $ne: 1 }, ...nameFilter }, "name", "Panchayat");
      }
      if (!validObjectId(panjaythId)) return failure("Invalid panjaythId");
      const selectedPanjaythId = objectId(panjaythId);
      if (!allowedPanjaythIds.some((id) => id.equals(selectedPanjaythId))) return failure("Selected Panchayat is outside your assigned area");
      if (!villageId) {
        return paginate(villageSchema, { panjaythId: selectedPanjaythId, s_delete: { $ne: 1 }, ...nameFilter }, "name panjaythId", "Village", "panjaythId");
      }
      if (!validObjectId(villageId)) return failure("Invalid villageId");
      const selectedVillageId = objectId(villageId);
      const village = await villageSchema.findOne({ _id: selectedVillageId, panjaythId: selectedPanjaythId, s_delete: { $ne: 1 } }).select("_id").lean();
      if (!village) return failure("Selected Village does not belong to the selected Panchayat or is inactive");
      return paginate(WardSchema, { villageId: selectedVillageId, s_delete: { $ne: 1 }, ...nameFilter }, "name villageId", "Ward", "villageId");
    } catch (error: any) {
      return failure("Unable to fetch People Issues geographical options", [error.message]);
    }
  }

  async create(userId: string, input: any = {}, uploadedFiles: any = {}): Promise<any> {
    try {
      const dateKey = String(input.dateKey || "").trim();
      const problemType = String(input.problemType || "").trim();
      const description = String(input.description || "").trim();
      const problemFor = String(input.problemFor || "").trim();

      if (!isValidDateKey(dateKey)) return failure("A valid issue date in YYYY-MM-DD format is required");
      if (dateKey > getIstDateKey()) return failure("Issue date cannot be in the future");
      if (!problemType) return failure("Problem type is required");
      if (problemType.length > 100) return failure("Problem type must not exceed 100 characters");
      const selectedProblemType = await PeopleIssueProblemTypeModel.findOne({
        normalizedName: normalizeProblemType(problemType),
        isActive: true,
      }).select("name").lean();
      if (!selectedProblemType) return failure("Selected problem type is invalid or inactive");
      if (!description) return failure("Issue description is required");
      if (description.length > 10000) return failure("Issue description must not exceed 10000 characters");
      if (!["Panchayat", "Village", "Ward", "By People"].includes(problemFor)) {
        return failure("Problem For must be Panchayat, Village, Ward or By People");
      }

      const images = getUploadedFiles(uploadedFiles, "images");
      const videos = getUploadedFiles(uploadedFiles, "video");
      const audios = getUploadedFiles(uploadedFiles, "audio");
      const allowedPanjaythIds = await getAssignedPanjayths(userId);
      if (!allowedPanjaythIds.length) return failure("No Panchayath is assigned to your account");

      const targetData: any = {};
      if (problemFor === "Panchayat" || problemFor === "Village" || problemFor === "Ward") {
        const panjaythId = String(input.panjaythId || "");
        if (!validObjectId(panjaythId)) return failure("A valid panjaythId is required");
        if (!allowedPanjaythIds.some((id) => String(id) === panjaythId)) {
          return failure("Selected Panchayat is outside your assigned area");
        }
        const panjayth = await panjayathSchema.findOne({ _id: objectId(panjaythId), s_delete: { $ne: 1 } })
          .select("_id name").lean();
        if (!panjayth) return failure("Selected Panchayat was not found or is inactive");
        targetData.panjaythId = panjayth._id;
        targetData.panjaythSnapshot = panjayth.name;

        if (problemFor === "Village" || problemFor === "Ward") {
          const villageId = String(input.villageId || "");
          if (!validObjectId(villageId)) return failure("A valid villageId is required");
          const village = await villageSchema.findOne({
            _id: objectId(villageId), panjaythId: panjayth._id, s_delete: { $ne: 1 },
          }).select("_id name panjaythId").lean();
          if (!village) return failure("Selected Village does not belong to the selected Panchayat or is inactive");
          targetData.villageId = village._id;
          targetData.villageSnapshot = village.name;
        }

        if (problemFor === "Ward") {
          const wardId = String(input.wardId || "");
          if (!validObjectId(wardId)) return failure("A valid wardId is required");
          const ward = await WardSchema.findOne({
            _id: objectId(wardId), villageId: targetData.villageId, s_delete: { $ne: 1 },
          }).select("_id name villageId").lean();
          if (!ward) return failure("Selected Ward does not belong to the selected Village or is inactive");
          targetData.wardId = ward._id;
          targetData.wardSnapshot = ward.name;
        }
      } else {
        const memberData = await getPersonData(String(input.memberId || ""), allowedPanjaythIds);
        targetData.memberId = memberData.memberId;
        targetData.personSnapshot = memberData.personSnapshot;
        if (memberData.panjaythId) targetData.panjaythId = memberData.panjaythId;
        if (memberData.villageId) targetData.villageId = memberData.villageId;
        if (memberData.wardId) targetData.wardId = memberData.wardId;
        targetData.panjaythSnapshot = memberData.personSnapshot.panjayth;
        targetData.villageSnapshot = memberData.personSnapshot.village;
        targetData.wardSnapshot = memberData.personSnapshot.ward;
      }

      const issue = await PeopleIssueModel.create({
        createdBy: objectId(userId),
        dateKey,
        problemType: selectedProblemType.name,
        description,
        problemFor,
        ...targetData,
        images: images.map((file) => makeMedia(file)),
        video: videos.map((file) => makeMedia(file)),
        audio: audios.map((file) => makeMedia(file)),
      });

      return success("People Issue submitted successfully", sanitizeIssue(issue, true));
    } catch (error: any) {
      return failure("Unable to submit People Issue", [error.message]);
    }
  }

  async list(userId: string, filters: any = {}): Promise<any> {
    try {
      const limit = 10;
      const query: any = { createdBy: objectId(userId) };
      const selectedFilter = String(filters.filter || filters.problemFor || "All").trim();
      if (selectedFilter && selectedFilter !== "All") {
        if (selectedFilter === "Others") query.problemType = /^Others$/i;
        else if (["Panchayat", "Village", "Ward", "By People"].includes(selectedFilter)) query.problemFor = selectedFilter;
        else return failure("Filter must be All, By People, Panchayat, Village, Ward or Others");
      }
      if (filters.problemType !== undefined && String(filters.problemType).trim()) {
        query.problemType = String(filters.problemType).trim();
      }
      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const cursorDate = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (!decoded || typeof decoded.dateKey !== "string" || !cursorDate || Number.isNaN(cursorDate.getTime()) || !validObjectId(decoded._id)) {
          return failure("Invalid People Issues cursor");
        }
        query.$or = [
          { dateKey: { $lt: decoded.dateKey } },
          { dateKey: decoded.dateKey, created_at: { $lt: cursorDate } },
          { dateKey: decoded.dateKey, created_at: cursorDate, _id: { $lt: objectId(decoded._id) } },
        ];
      }
      const issues = await PeopleIssueModel.find(query)
        .sort({ dateKey: -1, created_at: -1, _id: -1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = issues.length > limit;
      const items = hasNextPage ? issues.slice(0, limit) : issues;
      const last: any = items[items.length - 1];
      const nextCursor = hasNextPage && last
        ? encodeListCursor({ dateKey: last.dateKey, createdAt: new Date(last.created_at).toISOString(), _id: String(last._id) })
        : null;
      return success("People Issues fetched successfully", {
        issues: items.map((issue: any) => sanitizeIssue(issue, false)),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch People Issues", [error.message]);
    }
  }

  async detail(userId: string, issueId: string): Promise<any> {
    try {
      if (!validObjectId(issueId)) return failure("Invalid People Issue ID");
      const issue = await PeopleIssueModel.findOne({
        _id: objectId(issueId),
        createdBy: objectId(userId),
      }).lean();
      if (!issue) return failure("People Issue not found");
      return success("People Issue details fetched successfully", sanitizeIssue(issue, true));
    } catch (error: any) {
      return failure("Unable to fetch People Issue details", [error.message]);
    }
  }

  async adminEmployees(filters: any = {}): Promise<any> {
    try {
      const limit = 10;
      const search = String(filters.search || "").trim();
      const employeeMatch: any = { role: "User", s_delete: { $ne: 1 } };
      if (search) {
        const safeSearch = escapeRegex(search);
        employeeMatch.$or = [{ name: { $regex: safeSearch, $options: "i" } }, { employeeCode: { $regex: safeSearch, $options: "i" } }];
        if (/^\d+$/.test(search)) employeeMatch.$or.push({ mobile: Number(search) });
      }
      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        if (!decoded || typeof decoded.name !== "string" || !validObjectId(decoded._id)) return failure("Invalid employee cursor");
        const cursorFilter = { $or: [{ name: { $gt: decoded.name } }, { name: decoded.name, _id: { $gt: objectId(decoded._id) } }] };
        if (employeeMatch.$or) {
          employeeMatch.$and = [{ $or: employeeMatch.$or }, cursorFilter];
          delete employeeMatch.$or;
        } else employeeMatch.$or = cursorFilter.$or;
      }
      const pipeline: any[] = [
        { $match: employeeMatch },
        { $lookup: { from: PeopleIssueModel.collection.name, let: { employeeId: "$_id" }, pipeline: [
          { $match: { $expr: { $eq: ["$createdBy", "$$employeeId"] } } },
          { $group: { _id: null, issueCount: { $sum: 1 }, latestIssueDate: { $max: "$dateKey" } } },
        ], as: "issueStats" } },
        { $addFields: {
          issueCount: { $ifNull: [{ $arrayElemAt: ["$issueStats.issueCount", 0] }, 0] },
          latestIssueDate: { $ifNull: [{ $arrayElemAt: ["$issueStats.latestIssueDate", 0] }, null] },
        } },
        { $project: {
          _id: 1, name: { $ifNull: ["$name", ""] }, employeeCode: { $ifNull: ["$employeeCode", null] },
          mobile: { $cond: [{ $ifNull: ["$mobile", false] }, { $toString: "$mobile" }, null] },
          designation: { $ifNull: ["$userRole", null] }, image: { $ifNull: ["$image", null] }, issueCount: 1, latestIssueDate: 1,
        } },
        { $sort: { name: 1, _id: 1 } },
        { $limit: limit + 1 },
      ];
      const rows = await UserSchema.aggregate(pipeline).allowDiskUse(true);
      const hasNextPage = rows.length > limit;
      const employees = hasNextPage ? rows.slice(0, limit) : rows;
      const last: any = employees[employees.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ name: last.name, _id: String(last._id) }) : null;
      return success("Employees fetched successfully", { employees, pagination: { limit, nextCursor, hasNextPage } });
    } catch (error: any) {
      return failure("Unable to fetch employees for People Issues", [error.message]);
    }
  }

  async adminList(filters: any = {}): Promise<any> {
    try {
      const limit = 10;
      const employeeId = String(filters.employeeId || "").trim();
      if (!validObjectId(employeeId)) return failure("A valid employeeId is required to fetch that employee's People Issues");
      const employee = await UserSchema.findOne({ _id: objectId(employeeId), role: "User", s_delete: { $ne: 1 } }).select("_id").lean();
      if (!employee) return failure("Employee not found or inactive");
      const query: any = { createdBy: objectId(employeeId) };
      const selectedFilter = String(filters.filter || "All").trim();

      if (selectedFilter && selectedFilter !== "All") {
        if (selectedFilter === "Others") {
          query.problemType = /^Others$/i;
        } else if (["Panchayat", "Village", "Ward", "By People"].includes(selectedFilter)) {
          query.problemFor = selectedFilter;
        } else {
          return failure("Filter must be All, By People, Panchayat, Village, Ward or Others");
        }
      }

      if (filters.problemType !== undefined && String(filters.problemType).trim()) {
        query.problemType = String(filters.problemType).trim();
      }
      const fromDate = String(filters.fromDate || "").trim();
      const toDate = String(filters.toDate || "").trim();
      if (fromDate && !isValidDateKey(fromDate)) return failure("fromDate must use YYYY-MM-DD format");
      if (toDate && !isValidDateKey(toDate)) return failure("toDate must use YYYY-MM-DD format");
      if (fromDate && toDate && fromDate > toDate) return failure("fromDate cannot be after toDate");
      if (fromDate || toDate) {
        query.dateKey = {};
        if (fromDate) query.dateKey.$gte = fromDate;
        if (toDate) query.dateKey.$lte = toDate;
      }

      const search = String(filters.search || "").trim();
      if (search) {
        const safeSearch = escapeRegex(search);
        const searchConditions: any[] = [
          { problemType: { $regex: safeSearch, $options: "i" } },
          { description: { $regex: safeSearch, $options: "i" } },
          { problemFor: { $regex: safeSearch, $options: "i" } },
          { panjaythSnapshot: { $regex: safeSearch, $options: "i" } },
          { villageSnapshot: { $regex: safeSearch, $options: "i" } },
          { wardSnapshot: { $regex: safeSearch, $options: "i" } },
          { "personSnapshot.fullName": { $regex: safeSearch, $options: "i" } },
          { "personSnapshot.voterId": { $regex: safeSearch, $options: "i" } },
        ];
        query.$and = [{ $or: searchConditions }];
      }

      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const cursorDate = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (!decoded || typeof decoded.dateKey !== "string" || !cursorDate || Number.isNaN(cursorDate.getTime()) || !validObjectId(decoded._id)) return failure("Invalid People Issues cursor");
        const cursorFilter = { $or: [
          { dateKey: { $lt: decoded.dateKey } },
          { dateKey: decoded.dateKey, created_at: { $lt: cursorDate } },
          { dateKey: decoded.dateKey, created_at: cursorDate, _id: { $lt: objectId(decoded._id) } },
        ] };
        query.$and = [...(query.$and || []), cursorFilter];
      }
      const issueRows = await PeopleIssueModel.find(query)
        .sort({ dateKey: -1, created_at: -1, _id: -1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = issueRows.length > limit;
      const issues = hasNextPage ? issueRows.slice(0, limit) : issueRows;
      const lastIssue: any = issues[issues.length - 1];
      const nextCursor = hasNextPage && lastIssue
        ? encodeListCursor({ dateKey: lastIssue.dateKey, createdAt: new Date(lastIssue.created_at).toISOString(), _id: String(lastIssue._id) })
        : null;
      const submitterIds = [...new Set(issues.map((issue: any) => String(issue.createdBy)).filter(validObjectId))];
      const submitters = submitterIds.length
        ? await UserSchema.find({ _id: { $in: submitterIds.map(objectId) } })
            .select("name mobile employeeCode userRole image role s_delete")
            .lean()
        : [];
      const submitterMap = new Map((submitters as any[]).map((user: any) => [String(user._id), user]));

      return success("People Issues fetched successfully", {
        issues: issues.map((issue: any) => ({
          ...sanitizeIssue(issue, false, "/people-issues/admin/media"),
          submittedBy: (() => {
            const user: any = submitterMap.get(String(issue.createdBy));
            return user ? {
              _id: user._id,
              name: user.name || "",
              employeeCode: user.employeeCode || null,
              mobile: user.mobile !== undefined && user.mobile !== null ? String(user.mobile) : null,
              designation: user.userRole || null,
              image: user.image || null,
            } : null;
          })(),
        })),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch People Issues for admin", [error.message]);
    }
  }

  async adminDetail(employeeId: string, issueId: string): Promise<any> {
    try {
      if (!validObjectId(employeeId)) return failure("Invalid employee ID");
      if (!validObjectId(issueId)) return failure("Invalid People Issue ID");
      const issue = await PeopleIssueModel.findOne({
        _id: objectId(issueId),
        createdBy: objectId(employeeId),
      }).lean();
      if (!issue) return failure("People Issue not found");
      const submitter: any = await UserSchema.findById(issue.createdBy)
        .select("name mobile employeeCode userRole image role s_delete")
        .lean();
      return success("People Issue details fetched successfully", {
        ...sanitizeIssue(issue, true, "/people-issues/admin/media"),
        submittedBy: submitter ? {
          _id: submitter._id,
          name: submitter.name || "",
          employeeCode: submitter.employeeCode || null,
          mobile: submitter.mobile !== undefined && submitter.mobile !== null ? String(submitter.mobile) : null,
          designation: submitter.userRole || null,
          image: submitter.image || null,
        } : null,
      });
    } catch (error: any) {
      return failure("Unable to fetch People Issue details for admin", [error.message]);
    }
  }

  async getMedia(userId: string, mediaId: string, isAdmin = false): Promise<any> {
    try {
      if (!mediaId || mediaId.length > 100) return failure("Invalid media ID");
      const mediaQuery: any = {
        $or: [
          { "images.mediaId": mediaId },
          { "video.mediaId": mediaId },
          { "audio.mediaId": mediaId },
        ],
      };
      if (!isAdmin) mediaQuery.createdBy = objectId(userId);
      const issue = await PeopleIssueModel.findOne(mediaQuery).select("images video audio").lean();
      if (!issue) return failure("Media not found");

      const media = [
        ...(issue.images || []),
        ...(issue.video || []),
        ...(issue.audio || []),
      ].find((item: any) => item.mediaId === mediaId);
      if (!media?.storedName) return failure("Media not found");

      let folder = "images";
      if ((issue.video || []).some((item: any) => item.mediaId === mediaId)) folder = "videos";
      else if ((issue.audio || []).some((item: any) => item.mediaId === mediaId)) folder = "audio";
      const filePath = path.resolve(uploadRoot, folder, path.basename(media.storedName));
      if (!filePath.startsWith(`${path.resolve(uploadRoot)}${path.sep}`)) {
        return failure("Media path is not permitted");
      }
      if (!fs.existsSync(filePath)) return failure("Media file is unavailable");

      return success("People Issue media retrieved successfully", {
        filePath,
        mimeType: media.mimeType,
        originalName: media.originalName,
      });
    } catch (error: any) {
      return failure("Unable to retrieve People Issue media", [error.message]);
    }
  }
}
