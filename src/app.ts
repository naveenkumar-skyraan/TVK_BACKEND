import express from "express"
import dotenv from "dotenv"
import path from "node:path"
import { fileURLToPath } from "node:url"
import swaggerui from 'swagger-ui-express'
import swaggerFile from "./config/swagger-output.json" with {type:"json"}
import routerMembers from "./router/member.Router.js"
import { db } from "./db/db.js"
import routerWard from "./router/ward.Router.js"
import routerBooth from "./router/booth.Router.js"
import routerUser from "./router/user.Router.js"
import routerConstituency from "./router/constituency.Router.js";
import districtRouter from "./router/district.router.js";
import routerDistrict from "./router/district.router.js";
import routerPanjayth from "./router/panjayth.router.js";
import routerVillage from "./router/village.Router.js";
import { AuthClass } from "./middleware/auth.middleware.js";
import cors from 'cors'
import routerAdmin from "./router/admin.Router.js";
import taskRouter from "./router/task.Router.js";
import { initializeTaskDatabase } from "./db/taskDatabase.js";
import { initializeUserModulesDatabase } from "./db/userModulesDatabase.js";
import { initializeAttendanceTrackingDatabase } from "./db/attendanceTrackingDatabase.js";
import attendanceUserRouter from "./router/attendanceUser.Router.js";
import attendanceAdminRouter from "./router/attendanceAdmin.Router.js";
import noteRouter from "./router/note.Router.js";
import calendarRouter from "./router/calendar.Router.js";
import peopleIssueRouter from "./router/peopleIssue.Router.js";
import holidayAdminRouter from "./router/holidayAdmin.Router.js";
import { initializePeopleIssuesDatabase } from "./db/peopleIssuesDatabase.js";
import { initializeHolidayDatabase } from "./db/holidayDatabase.js";
import { startAttendanceAutoClockOutScheduler } from "./service/attendanceAutoClockOut.service.js";
import { getApiBaseUrl } from "./helper/apiBaseUrl.js";
// Resolve .env from the backend root, not process.cwd(). This works when
// running src/app.ts with tsx and when PM2 runs the compiled dist/app.js.
const appDirectory = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(appDirectory, "..")
dotenv.config({ path: path.join(backendRoot, ".env") })

const app = express()
const port = process.env.PORT

// Swagger uses the same public base URL as API-generated media links.
const swaggerDocument: any = swaggerFile;
const swaggerBaseUrl = new URL(getApiBaseUrl());
swaggerDocument.host = swaggerBaseUrl.host;
swaggerDocument.basePath = swaggerBaseUrl.pathname.replace(/\/+$/, "") || "/";
swaggerDocument.schemes = [swaggerBaseUrl.protocol.replace(":", "")];



app.use(express.json({ limit: "512kb" }))
app.use(express.urlencoded({extended:true}))
app.use(cors())

app.use("/swagger",swaggerui.serve,swaggerui.setup(swaggerDocument))
app.use("/member",routerMembers)
app.use("/ward",routerWard)
app.use("/booth",routerBooth)
app.use("/user",routerUser)
app.use("/constituency",routerConstituency)
app.use("/district",routerDistrict)
app.use("/panjayth",routerPanjayth)
app.use('/village',routerVillage)
app.use('/admin',routerAdmin)
app.use('/task', taskRouter)
app.use('/attendance/user', attendanceUserRouter)
app.use('/attendance/admin', attendanceAdminRouter)
app.use('/notes', noteRouter)
app.use('/calendar', calendarRouter)
app.use('/people-issues', peopleIssueRouter)
app.use('/holiday', holidayAdminRouter)
app.use("/",express.static("uploads"))

const startServer = async () => {
  await db();
  try {
    await initializeTaskDatabase();
  } catch (error) {
    console.error("Task module database initialization failed:", error);
  }
  let userModulesReady = false;
  try {
    await initializeUserModulesDatabase();
    userModulesReady = true;
  } catch (error) {
    console.error("Attendance, Notes and Attendance Policies database initialization failed:", error);
  }
  if (userModulesReady) startAttendanceAutoClockOutScheduler();
  try {
    await initializeAttendanceTrackingDatabase();
  } catch (error) {
    console.error("Attendance location tracking database initialization failed. Existing attendance APIs remain available:", error);
  }
  try {
    await initializePeopleIssuesDatabase();
  } catch (error) {
    console.error("People Issues database initialization failed:", error);
  }
  try {
    await initializeHolidayDatabase();
  } catch (error) {
    console.error("Holiday Admin database initialization failed:", error);
  }
  app.listen(port,()=>{
    console.log(`Server is on port ${port}`)
  });
};

startServer().catch((error) => {
  console.error("Server startup failed:", error);
  process.exit(1);
});