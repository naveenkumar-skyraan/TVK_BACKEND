import mongoose, { Schema } from "mongoose";
import type{ IUser } from "../interface/user.interface.js";

const userSchema = new Schema<IUser>({
  mobile: {
    type: Number,
    required: true,
      unique: true,

  },
  password: {
    type: String,
  },
  name: {
    type: String,
    required: true,
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
  },
  employeeCode: {
    type: String,
    trim: true,
    uppercase: true,
  },
  role:{
    type:String,
    required:true
  },
 userRole :{
    type:String,
    required:true
  },
  image: {
    type: String,
  },
  accountAccessModule:{
    type:String,
  },
  accountAccessPrivilege:{
    type:String
  },
  panjaythIds: [{
    type: Schema.Types.ObjectId,
    required: true,
    ref: "panjayth"
  }],
  s_delete:{
    type:Number,
    default:0
  }
});

// Supports cursor-paginated employee option and People Issues admin directory lists.
userSchema.index(
  { role: 1, s_delete: 1, name: 1, _id: 1 },
  { name: "idx_users_role_active_name_cursor" }
);

export const UserSchema = mongoose.model<IUser>("users", userSchema);
