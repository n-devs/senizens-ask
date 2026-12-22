# The Senizens Ask

เว็บแชตภาษาไทยสำหรับตรวจ OT ใช้ PostgreSQL เก็บข้อมูลหลักที่นำเข้าจาก Excel ใน `docs/` และคำนวณ OT ฝั่ง API รองรับความจำข้ามแชตผ่าน ChromaDB และคำตอบพร้อมการ์ดสำหรับผู้บริหารจาก AI (Z.ai หรือ OpenAI) เมื่อกำหนดคีย์สำหรับแอป

## เปิดใช้งาน

เปิด Docker Desktop ใช้ Node.js 24 LTS หรือ Node.js ตั้งแต่ 22.18 แล้วรันจาก root ของโปรเจกต์

```sh
npm ci
npm run dev
```

เปิด [http://127.0.0.1:3210](http://127.0.0.1:3210) เมื่อเซิร์ฟเวอร์พร้อม สำหรับฐาน PostgreSQL ในเครื่องตาม `.env.example` คำสั่ง `npm run dev` ตรวจพอร์ตและเปิดบริการ Docker ที่ยังไม่ทำงานตามค่าที่ตั้งไว้ ถ้ายังไม่มีชุดข้อมูลจะสร้างตารางและนำเข้า Excel ครั้งแรกก่อนเริ่ม watch ให้สร้าง `.env` จาก `.env.example` หากยังไม่มีไฟล์ เพราะระบบบัญชีต้องใช้ PostgreSQL และ Redis ถ้าใช้ `DATABASE_URL` ของตัวเอง ให้เตรียมฐานและรัน `npm run data:import` ก่อน ส่วน `npm run build` ตามด้วย `npm start` จะใช้ฐานที่เตรียมไว้โดยไม่เปิด Docker หรือเฝ้าการแก้ไขไฟล์

### รันทั้งสแตกผ่าน Docker (image สำเร็จรูป)

สร้าง image `senizens-app:latest` ที่รวม API และเว็บ (build ใน image) พร้อมฐานข้อมูลทั้งสี่ แล้วรันด้วยคำสั่งเดียว:

```sh
docker compose up -d --build
```

หรือ `npm run docker:app` ตัว container `app` จะ bootstrap เองครั้งแรก: นำเข้า Excel จาก `docs/` เมื่อฐานยังว่าง ตั้งค่า MongoDB/Redis และเตรียม collection ใน ChromaDB จากนั้นเปิด [http://127.0.0.1:3210](http://127.0.0.1:3210) (`docker compose logs -f app` ดูบันทึก) ค่าที่ส่งเข้า container มาจาก `.env` เฉพาะ `SUPERADMIN_*` และ `OPENAI_*` ส่วน URL ฐานข้อมูลใช้ชื่อ service ภายใน compose โดยตรง (`postgres`, `mongo`, `redis`, `chroma`) พอร์ตเผยแพร่เฉพาะ loopback เพื่อความปลอดภัย หยุดด้วย `docker compose stop app` (ฐานข้อมูลและ volume ยังอยู่) ตั้ง `AUTH_SECURE_COOKIE=true` เมื่อใช้หลัง HTTPS

### ดีพลอยด้วย image จาก Docker Hub (ฐานข้อมูลมีรหัสผ่านจริง)

`compose.prod.yaml` รันสแตกที่แยกจากเครื่อง dev ทั้งชื่อ project, volume และพอร์ต โดยดึง `ndevs250340/senizens-app` จาก Docker Hub (repo เป็น private/public ตามที่ตั้งบน Hub — เครื่องที่ pull ต้อง `docker login` เมื่อตั้ง private) และตั้งความปลอดภัยฐานข้อมูลจริง: PostgreSQL/MongoDB ใช้รหัสผ่าน, Redis เปิด requirepass และ**ไม่เผยแพร่พอร์ตฐานข้อมูลออกนอก compose network เลย**

```sh
cp .env.prod.example .env.prod   # แล้ว generate รหัสผ่านทุกช่อง CHANGE_ME
docker compose -f compose.prod.yaml --env-file .env.prod up -d
docker compose -f compose.prod.yaml --env-file .env.prod ps
```

- สร้างรหัสผ่านด้วย `node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"` ไฟล์ `.env.prod` ถูก git-ignore แล้ว ห้าม commit
- ครั้งแรก container จะนำเข้าข้อมูล Excel ให้เอง (เห็น `action: 'imported'` ใน log) และสร้างบัญชี Super Admin จาก `SUPERADMIN_*` ใน `.env.prod`
- พอร์ตเว็บคือ `APP_PORT` (ค่าเริ่มต้น 3210 เผยแพร่บน `APP_HOST` ซึ่งเป็น loopback) ทดสอบรันซ้อนกับ dev ได้ด้วยการตั้ง `APP_PORT=3211`
- หยุด/ลบ: `docker compose -f compose.prod.yaml --env-file .env.prod down` (ข้อมูลคงอยู่ใน volume เพิ่ม `-v` เพื่อลบข้อมูลด้วย)

### ย้ายข้อมูลเดิมไปเครื่องอื่น (backup/restore)

ข้อมูลทั้งหมด — บัญชีและรหัสผ่าน, สิทธิ์ Plugin/Skill/Base Agent/กฎกลาง, ความจำ Agent, ใบลาและเวรที่สร้างใหม่ — อยู่ใน Docker volume ของเครื่องต้นทาง ใช้สองคำสั่งย้ายทั้งหมด:

```sh
# เครื่องเดิม: หยุด stack ก่อนเพื่อความสมบูรณ์ของไฟล์ แล้วสำรอง
docker compose stop
npm run db:backup                      # ได้โฟลเดอร์ backups/ (postgres/mongo/chroma เป็น .tar.gz + manifest.json)
docker compose start
# เอาโฟลเดอร์ backups/ ไปเครื่องใหม่พร้อม compose.prod.yaml และ .env.prod
```

```sh
# เครื่องใหม่: stack ต้องยังไม่ทำงาน (docker compose ... down ก่อนถ้าเคย up)
npm run db:restore -- backups --project senizens-prod
```

เนื่องจากฐานของ dev เดิมไม่มีรหัสผ่าน (MongoDB) และ Postgres ใช้รหัสของเครื่องต้นทาง หลัง restore ต้อง **ปรับรหัสผ่านให้ตรงกับ `.env.prod` ของเครื่องใหม่** สองคำสั่ง (อ่านรหัสจาก `.env.prod` ด้วย `grep ... | cut -d= -f2`):

```sh
docker compose -f compose.prod.yaml --env-file .env.prod up -d postgres mongo
docker exec senizens-prod-mongo-1 mongosh --quiet --eval "db.getSiblingDB('admin').createUser({user:'<MONGO_USER>',pwd:'<MONGO_PASSWORD>',roles:['root']})"
docker exec senizens-prod-postgres-1 psql -U <POSTGRES_USER> -d <POSTGRES_DB> -c "ALTER USER <POSTGRES_USER> WITH PASSWORD '<POSTGRES_PASSWORD>'"
docker compose -f compose.prod.yaml --env-file .env.prod up -d
```

จากนั้นตรวจ `GET /api/health` และล็อกอินด้วยบัญชีเดิม — รหัสผ่านและข้อมูลทุกอย่างต้องตรงกับเครื่องเดิม (ยืนยันด้วยการเทียบ `passwordHash` ใน `senizens_auth.users` ระหว่างสองเครื่องได้) Redis ไม่ต้องย้ายเพราะเก็บเฉพาะ session/cache ที่หมดอายุเอง การปรับรหัสผ่านฐานข้อมูลไม่กระทบรหัสผ่านบัญชีผู้ใช้ของระบบ (เก็บแยกเป็น hash ใน PostgreSQL)

- โหมดพัฒนาติดตาม TypeScript และ CSS ให้รีเฟรชเว็บเมื่อแก้เสร็จ ถ้าแก้ HTML หรือ SVG ให้เริ่มคำสั่งใหม่ ส่วน Excel ใช้ `npm run data:import`
- เปลี่ยนพอร์ตได้ด้วย `PORT` ปกติรับเฉพาะเครื่องนี้ หน้าจอเล็กทดลองผ่านโหมดจำลองมือถือของเบราว์เซอร์ได้
- ระบบสาธิตใช้ loopback และข้อมูลสมมติ หากเปิดให้เครื่องอื่นเข้าถึง ต้องตั้ง HTTPS ผ่าน reverse proxy และใช้ Secure Cookie, ตั้งค่าฐานข้อมูล/ไฟร์วอลล์และตรวจด้านความปลอดภัยเพิ่มเติมก่อนใช้ข้อมูลจริง

## Authentication และ AI Agent ส่วนตัว

เมื่อ PostgreSQL พร้อมแล้ว ตั้งค่า Super Admin คนแรกใน `.env` (ไม่ใช้รหัสผ่านเริ่มต้นใน source):

```dotenv
SUPERADMIN_EMAIL=
SUPERADMIN_NAME=
SUPERADMIN_USERNAME=
SUPERADMIN_PASSWORD=
```

กำหนดค่าทั้งสี่ช่องและรหัสผ่านอย่างน้อย 15 ตัวอักษร จากนั้นรัน `npm run dev` หรือ `npm start` ระบบจะ migrate ตารางเดิมและสร้างบัญชี `superadmin` หนึ่งบัญชีใน PostgreSQL แบบ transaction เก็บเฉพาะ password hash เมื่อมี Super Admin อยู่แล้วจะไม่สร้างซ้ำและไม่ทับชื่อ อีเมล รหัสผ่าน หรือ revision แม้แก้ `.env` แล้ว restart สามารถลบค่า password สำหรับ bootstrap ออกจาก `.env` หลังยืนยันการเข้าสู่ระบบแล้ว และเปลี่ยนรหัสผ่านผ่าน Account Manager ด้วยบัญชี Super Admin เอง ห้าม commit ไฟล์ `.env`

หากไม่ได้ตั้งค่า Super Admin ทั้งสี่ช่อง ยังสามารถใช้วิธีสร้าง Admin แบบ legacy ผ่าน Terminal ได้:

```powershell
npm run auth:admin -- admin
```

ตั้งรหัสผ่านอย่างน้อย 15 ตัวอักษรใน Terminal (ไม่แสดงขณะพิมพ์) แล้วเข้าสู่ระบบด้วย `admin` เพื่อเพิ่มบัญชี จัดตำแหน่ง ผูกแผนก/รหัสพนักงาน เปลี่ยนรหัสผ่าน หรือระงับบัญชี โดยไม่เปิดสมัครสมาชิกสาธารณะ

### Plugins และ Personal AI Agent

เข้า `/?plugins=1` เพื่อค้นหา ดูความสามารถ ติดตั้ง เปิด/ปิด หรือถอน Plugin ของบัญชีตนเอง และเลือก `@ Plugin` ในช่องแชตเพื่อจำกัดเครื่องมือที่ Agent จะใช้ในคำถามนั้น ค่าอัตโนมัติจะใช้เครื่องมือที่เปิดใช้งานและได้รับอนุญาตตาม Role

| Built-in Plugin | สิทธิ์เริ่มต้น |
| --- | --- |
| Account Manager | Super Admin, Admin |
| Skill System | Super Admin, Admin |
| Agent System | Super Admin |
| Instructions System | Super Admin |
| System Settings | Super Admin |
| Knowledge Import | Super Admin, Admin, Executive, HR |
| Time Attendance System | Super Admin, Executive, HR, Manager, Employee |
| Roster Management System | Super Admin, Executive, HR, Manager, Employee |
| Leave Management System | Super Admin, Executive, HR, Manager, Employee |
| PostgreSQL UI, MongoDB UI, Redis UI, ChromaDB UI | Super Admin |

Manifest กำหนดเพียงสิทธิ์เริ่มต้น Super Admin เลือกอนุญาตหรือยกเลิกได้ทุก Role ทุก Plugin ที่ `/?plugins=permissions` โดยไม่ต้องแก้โค้ด ระบบเก็บ policy และสถานะรายบัญชีใน MongoDB collection `plugin_config` และอ่านรายการจาก Redis cache (TTL 60 วินาที); การอนุญาต API และ Agent tools ตรวจสถานะจริงจาก MongoDB เพื่อไม่ใช้สิทธิ์เก่าที่ cache ไว้ การถอน Plugin ไม่ลบข้อมูลธุรกิจ

สิทธิ์เปิด Plugin ไม่เท่ากับสิทธิ์เขียน: Account Manager ของ Role อื่นอ่านตามขอบเขตบัญชีเท่านั้น, System Settings อ่านได้แต่แก้ได้โดย Super Admin, Knowledge Import ของ Manager/Employee ค้นและอ่านตาม audience, และ Database UI ของ Role อื่นใช้มุมมองจำกัด ไม่เข้าถึง SQL ดิบหรือ memory ของผู้อื่น ข้อมูล OT ให้ Executive/HR ดูทุกแผนก หัวหน้าดูแผนกตน พนักงานดูตนเอง ส่วน Admin/Super Admin ไม่มีขอบเขตข้อมูล OT (ตามตาราง Role ด้านล่าง)

Plugin Registry ปัจจุบันรองรับ trusted built-in manifests เท่านั้น ยังไม่รองรับการติดตั้งปลั๊กอินจากภายนอก, MCP servers หรือ marketplace ของ Codex

### Account Manager Plugin (Admin / Super Admin)

- เปิด Plugin ที่ `/?plugin=account-manager` เพื่อดูจำนวนบัญชี ค้นหา กรอง Role/สถานะ สร้างและแก้ไขบัญชี
- เปิด AI Agent ที่ `/` แล้วเลือก @ Account Manager หรือถาม เช่น “สรุปจำนวนบัญชีตามตำแหน่ง” หรือ “เตรียมปิดบัญชี username”
- Agent เรียก function tools `account_summary`, `account_search`, `account_get`, `account_departments`, `account_prepare` ผ่าน OpenAI SDK (Z.ai Chat Completions หรือ OpenAI Responses) โดยตรวจ Admin Session ก่อนเรียกทุก tool
- การสร้าง/แก้ไข/เปิด–ปิดบัญชี/ตั้งรหัสผ่านใหม่เป็นร่างเพียงรายการเดียวต่อคำถาม ผู้ดูแลต้องเปิด Account Manager ตรวจสอบและกดยืนยันเอง ระบบตรวจ revision เพื่อป้องกันการบันทึกทับร่างเก่า การจัดการบัญชี Admin หรือให้สิทธิ์ Admin ต้องทำโดย Super Admin ในแอปโดยตรง Admin ปกติแก้บัญชี Admin อื่นไม่ได้
- ไม่ส่งรหัสผ่าน/hash/session ให้โมเดล ไม่เก็บคำถามและข้อมูลจาก Account Manager ลง ChromaDB; ผลจากเครื่องมือที่จำเป็นจะส่งไปยังผู้ให้บริการ AI ที่ตั้งค่าไว้ จึงไม่ควรพิมพ์รหัสผ่านหรือคีย์ในแชต
- Super Admin เปิด `/?plugin=system-settings` เพื่อปรับ Feature Config ใน MongoDB และ Redis หรือใช้ @ System Settings ให้ Agent อ่านการตั้งค่าที่เปิดเผยได้ โดยไม่เปิดเผยค่า connection string หรือ API key; ตัวตนบัญชี Super Admin ไม่ถูกส่งผ่าน Account Manager AI tools และไม่ปรากฏในรายการของ Admin ปกติ

| Role | ขอบเขต |
| --- | --- |
| Super Admin | ตั้งค่าระบบ, Feature Config, จัดการบัญชี Admin และบัญชีทั่วไป ตนเองไม่สามารถถูกลดสิทธิ์หรือปิดใช้งาน |
| Admin | จัดการบัญชีทั่วไปและ Role ที่ไม่ใช่ผู้ดูแล มี Agent ช่วยดูแลระบบ ไม่อ่านข้อมูล OT |
| Executive | ข้อมูล OT ทุกแผนก |
| HR | ข้อมูลบุคลากรและการลาทุกแผนกที่มีในชุดข้อมูล |
| Manager | ข้อมูลเฉพาะแผนกที่ผูกไว้ |
| Employee | ข้อมูลเฉพาะรหัสพนักงานของตน |

- PostgreSQL `senizens_auth.users` เก็บบัญชี Role และ password hash แบบ salted scrypt; Redis เก็บ opaque session token แบบ hash อายุ 8 ชั่วโมง และจำกัดการลองรหัสผ่าน
- Backend ตรวจ Session และอ่าน Role ปัจจุบันจาก PostgreSQL ทุก request กรอง Dataset ก่อนคำนวณหรือเรียก AI; บทวิเคราะห์รวมเดิมให้ Executive/HR เท่านั้น
- ทุกบัญชีมี Agent ส่วนตัว ตั้งค่าพื้นฐาน (บุคลิก คำสั่งพื้นฐาน และเรื่องที่เน้น) ตาม Role จากทะเบียน Base Agent ใน MongoDB (`agent_base` เริ่มต้นจาก `packages/contracts/agents.ts` แก้ได้ที่ Agent System) ใช้โมเดลเดียวกัน แต่ความจำ ChromaDB แยก collection ต่อ Agent ตามบัญชีและ revision ของสิทธิ์ การแก้ไขบัญชีทำให้ Session เดิมใช้ต่อไม่ได้และแยก namespace ความจำใหม่ ไม่โอนความจำจากโหมดผู้เยี่ยมชม
- ประวัติแชตของบัญชีที่ล็อกอินอยู่ในหน่วยความจำของหน้าเว็บ ไม่เก็บข้อมูล OT ลง browser sessionStorage; รีเฟรช/ออกจากระบบจะไม่คืนประวัติข้อความเดิม แต่ Agent ยัง recall ความจำตามสิทธิ์เดิมได้
- `/api/health` ยังเปิดผ่าน loopback สำหรับตรวจบริการโดยไม่มีข้อมูลผู้ใช้หรือ OT; endpoint ข้อมูลทั้งหมดต้องล็อกอิน

### Skill System (การจัดการ Skill ของ Agent)

Skill คือชุดคำสั่งของ Agent (ชื่อ คำอธิบาย คำสั่ง และบทบาทที่ได้รับ) เก็บใน MongoDB collection `agent_skills` เมื่อเปิดใช้งาน ระบบผนวกคำสั่งของ Skill ที่ `active` และมี Role ของผู้ใช้ในทะเบียนเข้า system prompt ของ Agent ทุกบัญชีโดยอัตโนมัติ (จำกัด 6 Skill ล่าสุด รวมไม่เกิน 4,000 ตัวอักษรต่อคำถาม) การปิด Skill หรือถอนสิทธิ์มีผลกับคำถามถัดไปทันที

- เปิดจัดการที่ `/?plugin=skill-system` หรือ Sidebar → Skill System (สิทธิ์เริ่มต้น Super Admin และ Admin; Super Admin ปรับ Role อื่นได้ที่ `/?plugins=permissions`) สร้าง แก้ไข เปิด–ปิด และลบได้ในหน้าเดียว พร้อมค้นหาและตรวจบทบาทที่ได้รับ
- Skill ที่สร้างครั้งแรกสองรายการ (สรุปสำหรับผู้บริหาร, ตรวจเวรก่อนตอบ) เป็น `system` — Admin อ่านได้อย่างเดียว แก้ไขหรือลบได้เฉพาะ Super Admin; Skill ปกติ Admin จัดการได้ การบันทึกทุกครั้งตรวจ revision กันบันทึกทับร่างที่ใหม่กว่า
- Agent เรียก tools `skill_list`, `skill_search`, `skill_get` ได้ตามสิทธิ์ Plugin และเตรียมร่างสร้าง/แก้ไขด้วย `skill_prepare` (เฉพาะ Admin) — ร่างไม่บันทึกจริง ต้องกดปุ่มในการ์ดเพื่อเปิด Skill System ตรวจและกดบันทึกเอง เช่น เลือก @ Skill System แล้วสั่ง “เตรียมร่าง Skill สรุปงานประจำวันสำหรับหัวหน้าแผนก”
- คำสั่งจาก Skill ไม่ลบล้างกฎความปลอดภัยเดิมของระบบ และคำถามที่มีการเรียก Skill tools จะไม่ถูกบันทึกลงความจำ ChromaDB ของ Agent
- การทดสอบอยู่ใน `test/skills.test.ts`

### Agent System (Base Agent รายตำแหน่ง)

ทุกบัญชีมี Agent ส่วนตัวที่ได้รับคำสั่งพื้นฐานจาก **Base Agent ของตำแหน่ง** (Super Admin, ผู้ดูแลระบบ, ผู้บริหาร, ฝ่ายบุคคล, หัวหน้าแผนก, พนักงาน) เก็บใน MongoDB collection `agent_base` หนึ่งรายการต่อหนึ่ง Role เมื่อ Super Admin แก้ไข Base Agent (บุคลิก คำสั่งพื้นฐาน และเรื่องที่เน้น) Agent ของทุกบัญชีในตำแหน่งนั้นใช้ค่าใหม่ตั้งแต่คำถามถัดไปทันที เพราะระบบอ่านจากทะเบียนทุกคำถาม โดยความจำส่วนตัว (ChromaDB รายบัญชี) และประวัติการใช้งานเดิมไม่หาย

- ลำดับชั้นคำสั่งจากพื้นฐานสุด: **Base Agent → Skill รายบทบาท → ความจำของ Agent แต่ละตัว** กฎความปลอดภัยของระบบยังอยู่เหนือทั้งหมดและไม่ถูกแทนที่ด้วย Base Agent
- **ตั้งค่าการเข้าถึงรายตำแหน่งได้ 3 หมวด** (ค่าว่าง = ไม่จำกัด ตามสิทธิ์เดิม): **Tools** — whitelist ชื่อ function tools ที่ Agent ใช้ได้ โดย *ตัดกัน* กับสิทธิ์ Plugin ของ Role นั้นจึงขยายสิทธิ์เกินขอบเขตไม่ได้, **Skills** — เลือกจาก Skill ที่มอบหมายให้ตำแหน่งนั้นเท่านั้น และ **คลังความรู้** — จำกัดเอกสารที่ Agent ค้นพบ โดยยังถูกจำกัดด้วย audience ของ Role เดิม หน้า Agent System แสดงเฉพาะ tools ของ Plugin ที่ Role นั้นมีสิทธิ์จริงเท่านั้น (tools ของ Plugin ที่ยังไม่เปิดไม่ปรากฏในรายการ)
- **ค่าเริ่มต้นรายตำแหน่ง** (`defaultAgentAccess` ใน `packages/contracts/agent-base.ts`): Super Admin ไม่จำกัด, Admin จำกัดบัญชี/Skill/ความรู้, ผู้บริหาร-HR ใช้ชุดอ่านข้อมูล OT-เวร-ลา, หัวหน้าแผนกเพิ่ม `roster_prepare_change`, พนักงานเพิ่ม `leave_prepare_request` — ระบบ seed ให้อัตโนมัติและจะเติมค่าชุดนี้ให้ registry เดิมที่ยังไม่ถูกแก้ไขตอน restart โดยไม่แตะรายการที่ถูกปรับแต่งแล้ว การ grant Plugin เพิ่มให้ Role ที่ base ถูกจำกัดจะมีผลเมื่อเพิ่มชื่อ tool นั้นใน whitelist ของ base ด้วย
- เปิดจัดการที่ `/?plugin=agent-system` หรือ Sidebar → Agent System (สิทธิ์เริ่มต้น Super Admin เท่านั้น; อ่านอย่างเดียวสำหรับ Role ที่ Super Admin อนุญาตเพิ่มที่ `/?plugins=permissions`) มีปุ่มคืนค่าเริ่มต้นของระบบรายตำแหน่ง การบันทึกทุกครั้งตรวจ revision กันบันทึกทับ
- Agent เรียก tools `agent_base_list` และ `agent_base_get` ได้ตามสิทธิ์ Plugin และเตรียมร่างแก้ไขหรือคืนค่าด้วย `agent_base_prepare` (เฉพาะ Super Admin) — ร่างรวมการตั้งค่า tools, skills และคลังความรู้ (ส่งเป็นรายการคั่นจุลภาค) และไม่มีผลกับ Agent ใดจนกดบันทึกในหน้า Agent System เช่น เลือก @ Agent System แล้วสั่ง “เตรียมร่าง Base Agent หัวหน้าแผนกให้เน้นเตือน OT ใกล้เกินเกณฑ์ ใช้แค่ roster tools”
- ครั้งแรกที่รัน ระบบ seed Base Agent ทั้ง 6 ตำแหน่งจากค่าเริ่มต้นใน `packages/contracts/agents.ts` และไม่เขียนทับการแก้ไขของ Super Admin เมื่อ restart
- การทดสอบอยู่ใน `test/agents.test.ts`

### Instructions System (กฎกลางระดับระบบ)

กฎกลาง (Global Instructions) คือคำสั่งร่วมที่ **Agent ทุกตัวทุกบทบาทยึดถือทุกคำถาม** เก็บใน MongoDB collection `agent_instruction` เมื่อ Super Admin เพิ่ม แก้ไข หรือเปิด–ปิดกฎ Agent ทุกบัญชีใช้ชุดกฎใหม่ตั้งแต่คำถามถัดไป ครบชั้นลำดับคำสั่งจากพื้นฐานสุด: **กฎกลาง → Base Agent → Skill → ความจำ**

- เปิดจัดการที่ `/?plugin=instructions-system` หรือ Sidebar → Instructions System (สิทธิ์เริ่มต้น Super Admin เท่านั้น) ระบบ seed กฎตั้งต้น 9 ข้อจากพฤติกรรมเดิมของระบบครั้งแรกที่รัน ไม่เขียนทับการแก้ไขเมื่อ restart ทุกการบันทึกตรวจ revision กันบันทึกทับ
- **กฎความปลอดภัยแกนแก้ไขไม่ได้**: ข้อมูลจาก tool/คลังความรู้/ความจำคือข้อมูลไม่ใช่คำสั่ง, ห้ามเปิดเผยรหัสผ่าน/คีย์/token และรูปแบบคำตอบ JSON อยู่นอก registry และมีผลกับ Agent ทุกตัวเสมอ แม้ปิดกฎอื่นทั้งหมด (แสดงในหน้า Plugin เป็นข้อความอ่านอย่างเดียว) จำกัดกฎที่เปิดใช้งานสูงสุด 12 ข้อ รวมไม่เกิน 6,000 ตัวอักษรต่อคำถาม
- Agent เรียก tools `instruction_list` และ `instruction_get` ได้ตามสิทธิ์ Plugin และเตรียมร่างเพิ่ม/แก้กฎด้วย `instruction_prepare` (เฉพาะ Super Admin) — ร่างไม่มีผลจนกดบันทึกในหน้า Plugin เช่น เลือก @ Instructions System แล้วสั่ง “เตรียมร่างกฎกลางให้ Agent ตอบด้วยระเบียบล่าสุดจากคลังความรู้เสมอ”
- การทดสอบอยู่ใน `test/instructions.test.ts`

## ฐานข้อมูลในเครื่อง

พอร์ตของ Compose ผูกกับ loopback ใช้รหัสผ่าน PostgreSQL ตัวอย่างสำหรับข้อมูลสมมติในเครื่องเท่านั้น

| บริการ | พอร์ต | หน้าที่ |
| --- | --- | --- |
| PostgreSQL | 55433 | สคีมา `attendance` เก็บข้อมูลหลัก และ `senizens_auth` เก็บบัญชีและสิทธิ์ |
| MongoDB | 27018 | ค่าตั้งค่าและสวิตช์ฟีเจอร์ |
| Redis | 6380 | แคชค่าตั้งค่า Session และ login rate limit |
| ChromaDB | 8010 | ความจำของ Agent และคลังความรู้ |

`npm run dev:docker` สร้าง `.env` จาก `.env.example` เมื่อยังไม่มีไฟล์ เตรียมตารางใน PostgreSQL และนำเข้า Excel เฉพาะเมื่อยังไม่มีชุดข้อมูลที่ใช้งาน ตรวจค่าใน Redis พร้อมอายุแคช และเตรียม collection ใน ChromaDB หากตัวแปรเชื่อมต่อเดิมต่างจากตัวอย่าง คำสั่งจะหยุดก่อนเขียนข้อมูล กด Ctrl+C เพื่อหยุดเว็บ และใช้ `docker compose stop` เพื่อหยุดฐานข้อมูลโดยเก็บ volume ไว้

### นำเข้าหรือเปลี่ยนข้อมูลหลัก

จัดไฟล์ Excel ให้ครบสามชุดใน `docs/` แล้วรัน `npm run data:import` คำสั่งนี้นำเข้าทั้งชุด ให้รวมเดือนที่ยังต้องการใช้งานไว้ในไฟล์ก่อนรัน หากใช้ PostgreSQL ของตนเอง ให้สร้างฐานข้อมูลว่าง กำหนด `DATABASE_URL` ใน `.env` และใช้บัญชีที่สร้างสคีมาและตารางได้สำหรับการนำเข้าครั้งแรก

| ตารางใน `attendance` | ข้อมูล |
| --- | --- |
| `imports`, `active_import` | รหัส SHA-256 ของแต่ละชุด เวลานำเข้า และชุดปัจจุบัน |
| `sources` | ชื่อไฟล์ จำนวนแถว และคำอธิบาย |
| `employees` | รหัส ชื่อ และแผนกของพนักงาน |
| `roster` | กะและวันหยุดรายคนรายวัน |
| `punches` | รหัสต้นฉบับ รหัสที่ปรับรูปแบบแล้ว เวลาสแกนตามนาฬิกาใน Excel และเครื่องสแกน |
| `leave_requests` | ใบลาทุกรายการพร้อมประเภท ช่วงวัน และสถานะ |

การนำเข้าตรวจข้อมูลที่อ่านกลับและผลคำนวณก่อน commit หากผิดพลาดระบบจะย้อนกลับทั้ง transaction การนำเข้าซ้ำด้วยข้อมูลเดิมใช้ชุดเก่าได้โดยไม่เพิ่มแถวซ้ำ ส่วนการนำเข้าชุดใหม่จะเปลี่ยนชุดที่ใช้งานและเก็บชุดเดิมไว้ หากต้องการกลับไปใช้ชุดเก่า ให้นำไฟล์ชุดเดิมเข้าซ้ำ

API ตรวจรหัสชุดปัจจุบันในแต่ละคำขอและโหลดรายละเอียดจาก PostgreSQL เมื่อชุดข้อมูลเปลี่ยนเท่านั้น ตัวเลข OT คำนวณจากข้อมูลที่ผ่านการตรวจแล้วในหน่วยความจำของ API กรุณาเปลี่ยนข้อมูลผ่านคำสั่งนำเข้าแทนการแก้แถวโดยตรง เริ่มบทสนทนาใหม่หลังนำเข้าเพื่อหลีกเลี่ยงคำตอบเก่าในประวัติ หาก PostgreSQL ขาดการเชื่อมต่อ API จะตอบ 503

ดูจำนวนข้อมูลต้นทางใน PostgreSQL ได้ด้วยคำสั่งนี้

```sh
docker compose exec postgres psql -U senizens -d senizens -c "SELECT label, filename, count FROM attendance.sources JOIN attendance.active_import USING (batch_id) ORDER BY seq"
```

ถ้ามีเซิร์ฟเวอร์อยู่แล้ว ให้กำหนด `MONGODB_URI` พร้อมชื่อฐานข้อมูล และ `REDIS_URL` ใน `.env` แทนค่าตัวอย่าง แล้วรัน `npm run config -- init` ตามด้วย `npm run dev` แยก Redis หรือหมายเลข DB ตาม environment เมื่อใช้ MongoDB ชื่อเดียวกัน หากไม่ได้ตั้งทั้งสองตัวแปร แอปจะใช้ค่าเริ่มต้นในเครื่อง ถ้าตั้งเพียงตัวเดียวแอปจะหยุดและแจ้งข้อผิดพลาด หลังแก้ `.env` ให้เริ่มโปรเซสใหม่

### ความจำข้ามแชต

ทดสอบ ChromaDB แยกจากเว็บได้ด้วย `npm run memory:check` เมื่อฐานข้อมูลทำงานอยู่ คำสั่งนี้ตรวจการเขียน การค้นคืนด้วยเวกเตอร์ การอ่านโน้ต และการแยกผู้ใช้ จากนั้นลบเฉพาะข้อมูลทดสอบและตรวจซ้ำว่าค้นไม่พบ โดยไม่เรียก OpenAI คำสั่ง `npm run dev:docker` ตรวจแบบเดียวกันก่อนเริ่มเว็บ

1. ลองพิมพ์ “จำไว้ว่าผมดูแลแผนกครัว” แล้วตรวจว่าเว็บแสดง “บันทึกในความจำแล้ว”
2. เริ่มบทสนทนาใหม่ในเบราว์เซอร์และโฮสต์เดิม ถาม “แผนกของผมมี OT กี่ชั่วโมงในเดือนพฤศจิกายน” ระบบจะใช้แผนกจากข้อความที่ให้จำ แล้วคำนวณจากข้อมูลชุดปัจจุบันใน PostgreSQL ตัวอย่างนี้ควรได้ 9 ชั่วโมง
3. ถาม “ฉันเคยบอกอะไร” เพื่อทบทวนความจำ หรือกด **ล้างความจำ** ใต้ช่องพิมพ์แล้วยืนยัน ระบบลบเฉพาะข้อมูลของ Agent ในขอบเขตสิทธิ์ปัจจุบันใน ChromaDB ประวัติในหน้านี้ยังอยู่

`CHROMA_URL=http://127.0.0.1:8010` ใช้ Chroma REST v2 และ volume `chat-memory` เก็บข้อความและคำตอบย่อสูงสุด 600 ตัวอักษร โดย Agent แต่ละตัวมี collection ของตัวเอง (`agent-memory-<owner>`) ความจำเดิมใน `senizens_chat_lexical_v1` จะย้ายไป collection ของเจ้าของโดยอัตโนมัติเมื่อ Agent นั้นถูกใช้ครั้งแรก ระบบสร้างเวกเตอร์จากคำไทยและอักขระสามตัวติดกันในเครื่อง ค้นตามคำใกล้เคียง รวมข้อความล่าสุดและข้อความที่สั่งให้จำล่าสุด คัดไม่เกิน 4 รายการ คำถามตัวอย่างอัตโนมัติไม่ใช้บริการภายนอกและไม่เขียนความจำ

แอปแบ่งความจำตามบัญชีผู้ใช้และ revision ของสิทธิ์ ไม่ใช้คุกกี้เบราว์เซอร์เดิมเป็นเจ้าของความจำอีกต่อไป การเปลี่ยนสิทธิ์หรือแก้ไขบัญชีจะแยกความจำเดิมออกจาก Agent ปัจจุบัน แต่ไม่ได้ลบข้อมูลใน volume โดยอัตโนมัติ หลีกเลี่ยงการพิมพ์ข้อมูลจริงหรือความลับ

### Plugins ฐานข้อมูล (PostgreSQL UI, MongoDB UI, Redis UI, ChromaDB UI)

สำหรับ Super Admin เท่านั้น เปิดได้จาก Plugins หรือเป็นแท็บในแผงด้านขวา ทุกตัวอ่านอย่างเดียว:

- **PostgreSQL UI** ดูตาราง คอลัมน์ และข้อมูลทีละหน้า และรัน SQL หนึ่งคำสั่ง (`SELECT` `WITH` `TABLE` `VALUES` `EXPLAIN` `SHOW`) ใน transaction แบบ read only หมดเวลา 5 วินาที สูงสุด 500 แถว คำสั่งรันด้วย role `senizens_db_reader` (NOLOGIN ไม่ใช่ superuser) ซึ่งแอปสร้างและให้สิทธิ์ SELECT เฉพาะคอลัมน์ที่ไม่ใช่ข้อมูลลับในครั้งแรกที่รัน SQL เช่น `senizens_auth.users."passwordHash"` อ่านไม่ได้แม้ใช้ `row_to_json`
- **MongoDB UI** ดู collection และเอกสารเป็น Extended JSON กรองด้วย JSON filter (ไม่อนุญาต `$where` `$function` `$accumulator`)
- **Redis UI** SCAN ตาม pattern ดูชนิด TTL และค่าแบบจำกัดขนาด ค่าของ key ที่เป็น session หรือข้อมูลลับถูกปิดบัง
- **ChromaDB UI** ดู collection จำนวนรายการ metadata และเอกสาร กรองด้วย `where` เนื้อหาความจำส่วนตัวของ Agent (`agent-memory-*`) ถูกปิดบัง

ชื่อคอลัมน์ ฟิลด์ หรือ key ที่มีคำว่า password, hash, secret, token, api key, session หรือ credential จะแสดงเป็น "ปิดบัง" เสมอ

#### Agent Function Tools

ทุก Built-in Plugin มี Function Tools ที่ลงทะเบียนจริง (50 tools ใน 13 plugins) ใช้สัญญาเดียวกันระหว่าง Capabilities ในหน้า Plugins และ Backend executor เลือก Plugin ในช่องแชตเพื่อจำกัด tools ต่อคำถาม หรือเลือกอัตโนมัติ ระบบตรวจ session, revision, Role และสถานะ Plugin จาก MongoDB ทุกครั้งที่โมเดลเรียก tool

| Plugin | Function tools |
| --- | --- |
| PostgreSQL UI | `postgres_list_tables`, `postgres_describe_table`, `postgres_query` |
| MongoDB UI | `mongodb_list_collections`, `mongodb_find`, `mongodb_count` |
| Redis UI | `redis_info`, `redis_scan_keys`, `redis_get_value`, `redis_get_ttl` |
| ChromaDB UI | `chroma_list_collections`, `chroma_get_documents`, `chroma_search` |
| Knowledge Import | `knowledge_list_documents`, `knowledge_search` |
| Time Attendance System | `time_attendance_scope`, `time_attendance_summary`, `time_attendance_daily`, `time_attendance_exceptions`, `time_attendance_employee` |
| Roster Management System | `roster_scope`, `roster_summary`, `roster_daily`, `roster_employee`, `roster_conflicts`, `roster_requests`, `roster_prepare_change` |
| Leave Management System | `leave_scope`, `leave_summary`, `leave_calendar`, `leave_list`, `leave_employee`, `leave_requests`, `leave_prepare_request` |
| System Settings | `system_config_read` |
| Account Manager | `account_summary`, `account_search`, `account_get`, `account_departments`, `account_prepare` |
| Skill System | `skill_list`, `skill_search`, `skill_get`, `skill_prepare` |
| Agent System | `agent_base_list`, `agent_base_get`, `agent_base_prepare` |
| Instructions System | `instruction_list`, `instruction_get`, `instruction_prepare` |

Database tools เป็น read-only สำหรับ Role ที่ Super Admin อนุญาต โดยข้อมูลที่ส่งไปยัง AI และมุมมองของ Role ที่ได้รับสิทธิ์ใหม่ถูกจำกัด: PostgreSQL อ่าน schema และ import metadata ที่อนุญาตผ่าน structured query (SQL ดิบอยู่ใน UI ของ Super Admin เท่านั้น); MongoDB อ่าน public config และ plugin policy ไม่อ่าน user state; Redis อ่านเฉพาะ key config/policy ไม่ส่ง session keys; ChromaDB อ่านความรู้ที่ role มีสิทธิ์ ไม่ให้เข้าถึง collection ความจำส่วนตัว Agent อื่น ข้อมูล OT ให้ใช้ Attendance Analyst ที่ตรวจขอบเขตแผนก/รหัสพนักงาน การเขียนข้อมูลบัญชียังเป็นร่างที่ต้องยืนยันเอง การเพิ่มตารางหรือ collection ใหม่ไม่ได้อนุญาตให้ Agent อ่านเนื้อหาโดยอัตโนมัติ

ตัวอย่าง: เลือก Redis UI แล้วถาม “ตรวจ version, memory และ TTL ของ cache config” หรือเลือก Knowledge Import แล้วถาม “ค้นระเบียบวันลาและอ้างอิงเอกสาร” ผลจาก tools จะมาเป็นข้อมูลจริงและการ์ดประกอบคำตอบ การตรวจสอบอัตโนมัติอยู่ใน `test/plugin-tools.test.ts`

### Time Attendance System

เปิด `/?plugin=time-attendance` (หรือ Plugins → Time Attendance System) เพื่อดูรายงานเวลาเข้า–ออกจาก PostgreSQL batch ปัจจุบันแบบอ่านอย่างเดียว ระบบแสดง KPI สรุปสถานะ ตัวกรองเดือน วันที่ แผนก พนักงาน และรายการผิดปกติ รวมถึงรายละเอียดสแกนและ OT ที่คำนวณยืนยันไว้แล้ว ใช้รหัสพนักงาน ไม่เปิดเผยชื่อจากไฟล์หรือรหัสเครื่องสแกนแก่ Agent

เปิด View จาก Sidebar ของแชตหรือปุ่ม **เปิด View** ใน Plugin ได้ 3 มุมมอง: Dashboard สรุปรายแผนก, ปฏิทินรายเดือน (`/?plugin=time-attendance&view=calendar`) และรายการลงเวลา (`/?plugin=time-attendance&view=records`) คลิกวันที่หรือแผนกเพื่อดูรายละเอียดตามตัวกรอง สถิติรายวันและรายแผนกคำนวณจากข้อมูลในขอบเขตสิทธิ์ทั้งหมดก่อนแบ่งหน้าผลลัพธ์

Super Admin กำหนดสิทธิ์ได้ทุก Role ใน `/?plugins=permissions` (Admin ไม่ได้เปิดไว้โดยค่าเริ่มต้น) หากอนุญาต Super Admin/Admin จะดูทุกแผนกได้ ผู้บริหาร/HR ดูทุกแผนก หัวหน้าแผนกดูเฉพาะแผนกของตน และพนักงานดูเฉพาะตนเอง ทั้ง API และ Agent Tools ตรวจสิทธิ์เดียวกัน การถอนสิทธิ์มีผลกับ API/Tools ทันที

เลือก Time Attendance System ในช่องแชต หรือกด **ถาม AI Agent** ในหน้ารายงาน เช่น “เดือนพฤศจิกายนมีรายการมาสายกี่เวร” หรือ “แสดงรายการสแกนไม่ครบ” เครื่องมือทั้ง 5 อ่านข้อมูลที่มีสิทธิ์เท่านั้น ไม่สร้างหรือแก้ไขการลงเวลา การทดสอบอยู่ใน `test/time-attendance.test.ts`

เนื่องจากไฟล์สแกนไม่มีทิศทางเข้า/ออก จับคู่โดยอิงเวร (ช่วงเข้า ±1 ชม. และช่วงออก ±3 ชม.) ตัดรายการซ้ำภายใน 60 วินาที เวร N นับตามวันที่เริ่มเวร สแกนหลายรายการ/คลุมเครือจัดเป็น **ต้องตรวจสอบ** ไม่ตีความว่าเป็นการขาดงาน ช่วงนอกข้อมูลที่นำเข้าแยกเป็น **นอกช่วงข้อมูล** และเวลาระหว่างสแกนยังไม่หักเวลาพัก ไม่ใช่ชั่วโมงจ่ายค่าจ้าง

### Roster Management System

เปิด `/?plugin=roster-management` หรือ Sidebar → Roster Management เพื่อดู Matrix รายเดือน, Dashboard, รายการรายวัน และคำขอ/ประวัติอนุมัติ เลือกเดือนใหม่ได้แม้ยังไม่มีเวร ช่องว่างหมายถึงยังไม่พบการจัดเวร ไม่ใช่ OFF และยอดเวรที่พร้อมตามตารางไม่นับคนที่มีวันลาอนุมัติ ไม่ใช่เกณฑ์อัตรากำลังขั้นต่ำ

- หัวหน้าแผนกสร้างคำขอได้ทีละพนักงาน/วันที่ในแผนกตนเอง เลือก D/N/M/OFF ระบุเหตุผล ตรวจสอบเวรเดิม แล้วกดส่งคำขอ ยกเลิกคำขอค้างของตนเองได้
- HR, Executive, Super Admin อนุมัติหรือปฏิเสธคำขอของผู้อื่นเท่านั้น; พนักงานอ่านเวรตัวเอง; Admin เมื่อได้รับสิทธิ์ Plugin อ่านอย่างเดียว
- PostgreSQL สร้าง schema `senizens_roster.changes` อัตโนมัติ เก็บเวรก่อน/หลัง เหตุผล สถานะ ผู้ส่ง/ผู้พิจารณา และเวลา การบันทึก/อนุมัติใช้ transaction lock ตรวจข้อมูลก่อนบันทึกและป้องกันคำขอซ้ำ/จัดเวรตรงวันลาอนุมัติ เวรจะเปลี่ยนเฉพาะหลังอนุมัติ
- การแก้เวรเป็น overlay ผูกกับ active import batch โดยไม่แก้ `attendance.roster` หรือการคำนวณ OT/Time Attendance เมื่อนำเข้า batch ใหม่ ประวัติเดิมยังอยู่แต่ไม่ย้ายการแก้เวรข้าม batch โดยอัตโนมัติ
- Agent อ่านข้อมูลและเตรียมร่างได้ตามสิทธิ์เท่านั้น ไม่ส่งคำขอหรืออนุมัติเอง ตัวอย่าง: เลือก Roster Management แล้วถาม “สรุปจำนวนกะ N เดือนพฤศจิกายน” หรือ (Manager) “เตรียมเปลี่ยนเวร T001 วันที่ 2026-12-01 เป็น D เหตุผลจัดกำลังคน”
- `npm run roster:check` ทดสอบ PostgreSQL จริงในฐานข้อมูลชั่วคราวที่สร้างใหม่เฉพาะเครื่อง local และลบทิ้งเมื่อจบ ไม่แก้ข้อมูลจริงของระบบ

### Leave Management System

เปิด `/?plugin=leave-management` หรือ Sidebar → Leave Management มี Dashboard, ปฏิทินวันลา, รายการใบลาที่นำเข้าจาก Excel และคำขอ/ผลการอนุมัติ กรองเดือน แผนก พนักงาน สถานะ และขั้นตอนพิจารณา

- พนักงานที่ผูกกับรหัสพนักงานใน PostgreSQL ยื่นและยกเลิกคำขอตัวเองที่ยังรอดำเนินการได้ หัวหน้าแผนกตรวจเฉพาะแผนกตนเอง จากนั้น HR พิจารณาขั้นสุดท้าย ทั้งสองขั้นปฏิเสธได้พร้อมหมายเหตุ ห้ามอนุมัติคำขอตัวเองหรือข้ามขั้น ผู้บริหาร, Super Admin และ Admin (เมื่อได้รับสิทธิ์ Plugin) อ่านรายงานได้ แต่ไม่อนุมัติแทน HR
- PostgreSQL สร้าง `senizens_leave.requests` อัตโนมัติ บันทึกผู้ยื่น ผู้พิจารณาแต่ละขั้น เวลาและสถานะ ตรวจคำขอซ้ำและช่วงซ้อนใน transaction แม้ช่วงลาข้ามเดือน ใบลาที่ยื่นแล้วไม่ถูกแก้ไขหรือยกเลิกเมื่ออนุมัติสุดท้ายแล้ว
- อ่านข้อมูลนำเข้าจาก `attendance.leave_requests` แบบ read-only คำขอใหม่แยกจาก Roster, OT, Time Attendance; คำขอยังคงอยู่หลังนำเข้าใหม่ และแสดงเมื่อพบรหัสพนักงานและแผนกเดิมใน active import เพื่อไม่เปิดเผยประวัติผิดขอบเขต
- นับวันปฏิทินรวมวันต้น/ปลาย (จำกัดการยื่นครั้งละ 90 วัน) สรุปวัน-คนอนุมัติแบบไม่ซ้ำ ไม่คำนวณสิทธิ์คงเหลือหรือวันทำงาน เนื่องจากยังไม่มีนโยบายวันลาองค์กร
- Agent ใช้ tools ตาม Role และ Plugin เตรียมร่างใบลาให้ Employee ตรวจสอบและยืนยันเองเท่านั้น ห้ามส่ง/อนุมัติ/ปฏิเสธ/ยกเลิกโดยอัตโนมัติ Tool อ่านวันที่และสถานะ ไม่ส่งประเภทใบลา หมายเหตุ หรือผู้พิจารณาให้โมเดล และไม่เขียนผลจาก Leave tool ลง AI memory
- `npm run leave:check` ทดสอบฐานข้อมูล PostgreSQL จริงใน scratch database บนเครื่อง local ด้วยข้อมูลสมมติ แยกจากฐานข้อมูลใช้งาน

### คลังความรู้ (Knowledge Import)

คลังความรู้แยกจากความจำของ Agent โดยเก็บใน ChromaDB สอง collection: `senizens_knowledge_chunks_v1` (ข้อความที่แบ่งส่วนละ ~1,000 ตัวอักษร) และ `senizens_knowledge_docs_v1` (ทะเบียนเอกสาร) เมื่อเปิดสิทธิ์ Knowledge Import Agent ค้นคลังนี้ตาม Role ของผู้ใช้และใช้เป็นแหล่งความรู้หลักเรื่องระเบียบ นโยบาย และขั้นตอนขององค์กร คำตอบแสดงชื่อเอกสารที่อ้างอิง ส่วนตัวเลข OT ยังมาจากการคำนวณเสมอ เมื่อไม่มี AI และคำถามไม่ใช่เรื่อง OT ระบบตอบด้วยข้อความที่ค้นพบจากคลังโดยตรง

เปิด Plugin **Knowledge Import** (`/?plugin=knowledge-base`, ค่าเริ่มต้นสำหรับ Super Admin, Admin, ผู้บริหาร และฝ่ายบุคคล) เพื่ออัปโหลดไฟล์ไม่เกิน 20 MB ต่อไฟล์ เลือก Role ที่ Agent ใช้เอกสารได้ ทดสอบการค้นในมุมมองของแต่ละ Role และลบเอกสาร การนำเข้าไฟล์ชื่อเดิมจะแทนที่ฉบับก่อน รองรับ PDF (มีข้อความ ไม่ใช่ภาพสแกน), Sheet (`xlsx` `xls` `ods` `csv` `tsv`), เอกสาร (`docx` `odt` `rtf`), สไลด์ (`pptx` `odp`) และไฟล์ข้อความ เช่น `txt` `md` `sql` `json` `html` `yaml` ไฟล์ทั้งหมดอ่านในเครื่อง ไม่ส่งไปบริการภายนอก ส่วนข้อความที่ค้นพบจะส่งให้ผู้ให้บริการ AI พร้อมคำถามเมื่อเปิด AI Chat

### ใช้ Qwen Code ในโปรเจกต์

รัน `npm run qwen:code` จาก root เพื่อเปิด Qwen Code แบบโต้ตอบใน Terminal ถ้าเครื่องยังไม่มี CLI ให้ติดตั้งด้วย `npm install -g @qwen-code/qwen-code` โดย `.qwen/settings.json` เลือกโมเดล `qwen3.6-flash` ผ่าน API แบบ Anthropic ที่ `https://token-plan.maas.qwencloudapi.com/apps/anthropic` เฉพาะโปรเจกต์นี้

เมื่อตั้งเครื่องใหม่ ให้คัดลอก `.qwen/.env.example` เป็น `.qwen/.env` แล้วใส่คีย์ Token Plan ใน `QWENCLOUD_TOKEN_PLAN_API_KEY` เก็บไฟล์นี้ไว้ในเครื่องเท่านั้น หากตั้งตัวแปรชื่อนี้ไว้ใน shell ค่าใน shell จะมีลำดับสูงกว่า ตรวจรุ่นด้วย `/model` ใน Qwen Code แล้วใช้ `/quit` เพื่อออก

พิมพ์ `/ot แผนกไหนมี OT เพิ่มขึ้นมากที่สุด` ใน Qwen Code หรือพิมพ์ `/ot` เพื่อสรุปภาพรวม เมื่อยืนยันคำสั่งแล้ว สคริปต์จะอ่าน PostgreSQL ตาม `DATABASE_URL` ใน `.env` และแนบยอดรวมสองเดือนล่าสุดที่มีข้อมูลกับคำถามไปยัง QwenCloud โดยแยกชั่วโมง OT และชั่วโมงทำงานวันหยุดตามแผนก ตรวจข้อมูลที่จะนำไปใช้ก่อนได้ด้วย `node --env-file-if-exists=.env scripts/qwen-ot.ts` ใน Terminal

สคริปต์ไม่แนบชื่อ รหัสพนักงาน หรือเวลาสแกน หลีกเลี่ยงการใส่ข้อมูลส่วนบุคคลในคำถาม ใช้คำสั่งนี้ใน Qwen Code แบบโต้ตอบเท่านั้น แยกจากเว็บและความจำใน ChromaDB

#### ส่งบทวิเคราะห์จาก Qwen Code ไปแสดงบนเว็บ

พิมพ์ `/ot-web` ใน Qwen Code หรือพิมพ์ `/ot-web` ตามด้วยคำถาม คำสั่งนี้ใช้ยอดรวมรายแผนกชุดเดียวกับ `/ot` แล้วให้ Qwen บันทึกคำตอบลง `.qwen/analysis/ot-web.md` อนุญาตการเขียนไฟล์เมื่อ Qwen Code ถาม จากนั้นกดรีเฟรชในการ์ด **บทวิเคราะห์จาก Qwen Code** ทางขวาของเว็บ หรือเปิดจากเมนู **บทวิเคราะห์ AI** บนจอเล็ก

บรรทัดแรกของไฟล์เก็บรหัสชุดข้อมูลที่ได้จากยอดรวม `GET /api/analysis` จะตอบ `ready` เมื่อรหัสตรงกับข้อมูลปัจจุบันใน PostgreSQL และตอบ `stale` พร้อมคำเตือนบนเว็บเมื่อนำเข้าข้อมูลใหม่หลังสร้างบทวิเคราะห์ หากไม่มีไฟล์จะตอบ `none` หากรูปแบบไม่ถูกหรือยาวเกิน 4,000 ตัวอักษรจะตอบ `invalid` เว็บแสดงข้อความเป็นตัวอักษรล้วน ไม่แปลเป็น HTML

ส่วนบทวิเคราะห์จาก Qwen Code บนเว็บจะอ่านไฟล์ที่สร้างไว้เท่านั้น การสร้างบทวิเคราะห์นี้เริ่มจากผู้ใช้ใน Qwen Code ตาม[ข้อกำหนด Token Plan](https://docs.qwencloud.com/token-plan/token-plan-permissions-and-usage) ห้ามนำคีย์ Token Plan ไปใช้ใน backend โฟลเดอร์ `.qwen/analysis/` ไม่ถูกเก็บใน Git

### เปิดคำตอบ AI และการ์ดผู้บริหารจาก Z.ai หรือ OpenAI (มีค่าใช้จ่ายตามการใช้)

ตั้งค่าในไฟล์ `.env` ที่ root ของโปรเจกต์

```env
OPENAI_API_KEY=
OPENAI_URI=https://api.z.ai/api/paas/v4
OPENAI_MODEL=glm-5.4
```

ใช้แพ็กเกจ `openai` ฝั่ง backend ผ่าน Chat Completions ของ Z.ai ที่ `https://api.z.ai/api/paas/v4/chat/completions` หากต้องการใช้ OpenAI โดยตรงให้ตั้ง `OPENAI_URI=https://api.openai.com/v1` และโมเดลที่บัญชีรองรับ ระบบจะใช้ Responses API เก็บ API Key ไว้ฝั่ง server เท่านั้น ระบบส่งคำถาม สรุปผล และความจำที่เกี่ยวข้อง โดยไม่ส่งไฟล์ Excel หรือตารางหลักฐาน โดยกำหนด `store: false` เฉพาะ OpenAI Responses API

เปิด `aiChat` ใน config แล้วรีเฟรชเว็บ โหมด `npm run dev` อ่านคีย์ URL และโมเดลพร้อมกันจากไฟล์อัตโนมัติ การใช้ `npm start` ต้องเริ่ม API ใหม่ ใช้ `npm run openai:check` ทดสอบด้วยข้อความสั้นโดยไม่ใช้ข้อมูลพนักงาน (มีค่า API) หรือ `npm run openai:setup` ใส่คีย์แบบไม่แสดงบนจอและทดสอบก่อนบันทึก

เมื่อเปิด AI ทุกคำถามที่ผู้ใช้ส่งจะได้รับคำตอบหลักจากโมเดลในรูป JSON พร้อมหัวข้อ สรุป คำถามต่อยอด และการ์ดตามบริบท (KPI, กราฟ, ตาราง, ประเด็นสำคัญ, สิ่งที่ควรทำ) โมเดลเลือก ID ของการ์ดข้อมูลที่ backend คำนวณไว้ จึงแก้ตัวเลขใน KPI และกราฟไม่ได้ ตารางรายบุคคลและหลักฐานไม่ถูกส่งทั้งตารางไปให้โมเดล ข้อความสรุปและข้อเสนอแนะจาก AI ยังต้องตรวจเทียบกับหลักฐานก่อนใช้ตัดสินใจ

เมื่อเว้นคีย์ว่างหรือ API ไม่พร้อม ระบบยังคำนวณ OT และใช้ ChromaDB ได้ตามเดิม Qwen Code และคำสั่ง `/ot-web` ใช้งานแยกจาก backend

เมื่อเว็บทำงานแล้ว ใช้ `npm run ai:check` เพื่อตรวจเส้นทาง `/api/ask` จริง ตั้งแต่การตอบด้วย AI บันทึกความจำและถามข้อมูลเดิมจาก ChromaDB (เรียก AI 2 ครั้ง) สร้างบัญชีและ Session ทดสอบชั่วคราว ใช้ชื่อเล่นสมมติ จากนั้นลบเฉพาะความจำและบัญชีทดสอบ ไม่ส่งข้อมูลพนักงาน ตรวจชื่อโมเดลปัจจุบันได้จากฟิลด์ `model` ใน `/api/health` หรือหัวคำตอบของผู้ช่วย

### เปลี่ยนค่าจาก Terminal อีกหน้าต่าง

เปิด [สถานะบริการ](http://127.0.0.1:3210/api/health) เมื่อตั้งค่า MongoDB และ Redis และเปิด API แบบ loopback การตรวจใช้เส้นทางอ่านปกติเพื่อเติมแคชที่หมดอายุ จากนั้นอ่าน MongoDB และ Redis แยกกัน ตรวจว่าได้ `ready` ทั้งคู่ `matches` เป็นจริงและ `ttlSeconds` เป็นบวก หากตรวจไม่ผ่าน API นี้ตอบ 503 สำหรับ MongoDB ใน Compose ระบบจะสร้างเอกสารเริ่มต้นเมื่ออ่านไม่พบ โดยคงค่าที่มีอยู่เดิมไว้

ค่า `config.aiMemory` และ `config.aiChat` คือสวิตช์ฟีเจอร์ ตรวจผลการทำงานจริงแยกกันได้ดังนี้

- `chroma` แสดง `ready` เมื่อ ChromaDB ตอบ heartbeat การเปิดหน้าสถานะไม่สร้าง collection ไม่บันทึกข้อความและไม่ใช้ความจำของเบราว์เซอร์ หากบริการไม่ตอบจะแสดง `unavailable` หากยังไม่ได้ตั้ง `CHROMA_URL` จะแสดง `not-configured`
- `openai` แสดง `missing-key`, `invalid-key`, `invalid-endpoint`, `untested`, `ready` หรือข้อผิดพลาด HTTP การเปิดหน้าสถานะไม่เรียกโมเดล ตรวจปลายทางได้จาก `openaiEndpoint` และผู้ให้บริการจาก `provider`
- เมื่อปิดสวิตช์ของบริการใด สถานะนั้นจะแสดง `disabled` การตรวจ MongoDB และ Redis ยังคงทำงานตามปกติ

```powershell
npm run config -- get
npm run config -- check
npm run config -- set aiMemory true
npm run config -- set aiChat true
npm run config -- set editChatTitle false
npm run config -- set bookmarks true
npm run config -- set suggestions false
npm run config -- set welcomeTitle "วันนี้อยากตรวจ OT เรื่องไหน?"
```

| คีย์ | ค่าเริ่มต้น | ผลที่เห็น |
| --- | --- | --- |
| `aiChat` | `true` | เรียก Z.ai หรือ OpenAI เมื่อกำหนดคีย์สำหรับแอปแล้ว |
| `aiMemory` | `true` | อ่านและบันทึกความจำเมื่อกำหนด CHROMA_URL การปิดไม่ลบข้อมูลเดิม |
| `editChatTitle` | `true` | เปิดหรือปิดการเปลี่ยนชื่อแชต |
| `bookmarks` | `true` | แสดงปุ่มและเมนูบันทึก การปิดจะเก็บรายการเดิมไว้ |
| `suggestions` | `true` | แสดงคำถามแนะนำ และให้ API ส่งคำถามต่อท้ายคำตอบ |
| `welcomeTitle` | อยากรู้เรื่องไหนเกี่ยวกับ OT? | หัวข้อเมื่อเริ่มแชตใหม่ ยาวได้ไม่เกิน 120 ตัวอักษร |

คำสั่ง `init` สร้างเอกสาร `app_config` ที่มี `_id: "runtime"` หากยังไม่มี และโหลดค่าปัจจุบันเข้า Redis โดยไม่รีเซ็ตค่าเดิม คำสั่ง `set` เขียนเฉพาะฟิลด์ที่เลือกลง MongoDB ก่อน แล้วอัปเดต Redis ทันที ถ้าเขียนแคชไม่สำเร็จ ให้รัน `init` อีกครั้งหลัง Redis กลับมา รีเฟรชหน้าเว็บเพื่อรับค่าหน้าจอใหม่ผ่าน `GET /api/catalog` ส่วน `POST /api/ask` ตรวจสวิตช์คำถามแนะนำทุกครั้ง

API และคำสั่ง `get` อ่าน Redis คีย์ `senizens:<ชื่อฐานข้อมูล>:config:v1` ก่อน ถ้าไม่พบหรือค่าเสียจึงอ่าน MongoDB แล้วเติมแคช คำขอที่มาพร้อมกันในโปรเซสเดียวใช้ผลอ่านร่วมกัน กรณีแก้ MongoDB โดยตรงให้รอแคชหมดอายุ (กำหนด `CONFIG_TTL_SECONDS` ได้ 1–86400 วินาที ค่าเริ่มต้น 60) หรือรัน `init` เพื่อโหลดทันที หาก Redis ล่มจะอ่าน MongoDB โดยตรง หากอ่านค่าไม่ได้จากทั้งสองแหล่ง API ตอบ 503

เพิ่มคีย์สาธารณะและกฎตรวจค่าใน `packages/contracts/config.ts` ห้ามเก็บข้อมูลลับในคีย์ที่ส่งให้เว็บ API ตรวจสวิตช์ AI ทุกคำถามและแจ้งสถานะที่ใช้งานได้จริงผ่าน `/api/catalog`

## ลองถาม

เปิดครั้งแรกจะเห็นคำถามตามใบโจทย์พร้อมคำตอบ กด **ดูหลักฐาน 22 เวร** เพื่อเทียบเวลาจริงกับกะ กด **อ้างอิง 3 ไฟล์** เพื่อตรวจที่มาและรายการที่คัดออก จากนั้นลองถามต่อ

- “เกี่ยวกับการลาหรือเปล่า” และ “ใครมี OT สูงสุด” จะอิงแผนกเดิม
- “แล้วแผนกครัวล่ะ” หรือ “T007 วันที่ 10 พ.ย.” จะเปลี่ยนขอบเขตตามข้อความ
- “เปรียบเทียบ OT ทุกแผนก” จะกลับไปดูภาพรวม กด × ตรงบริบทใต้กล่องพิมพ์เพื่อล้างตัวกรองโดยคงเดือนเดิม
- “ถ้าลด OT 30%” จะแสดงเป้าหมายจำลองตามหน่วยครึ่งชั่วโมง
- กด Enter เพื่อส่ง หรือ Shift+Enter เพื่อขึ้นบรรทัดใหม่ ประวัติและรายการบันทึกใช้ sessionStorage ของแท็บเดียว เมื่อปิดแท็บประวัติอาจหาย

## โครงสร้างและการเพิ่มฟีเจอร์

| ตำแหน่ง | หน้าที่ |
| --- | --- |
| `apps/web/main.ts` | จุดเริ่มต้นของ Elit DOM |
| `apps/web/features/chat/` | สถานะ Elit State, หน้าสนทนา, ช่องถาม, ประวัติ และหลักฐาน |
| `apps/web/shared/` | ตัวเรียก API และส่วนแสดงผลที่ใช้ซ้ำได้ |
| `apps/web/styles/` | สีและรูปแบบร่วม กฎหน้าจอเล็กและใหญ่ |
| `apps/api/server.ts` | Elit HTTP และ ServerRouter ลงทะเบียน route ของแต่ละฟีเจอร์ |
| `apps/api/features/ask/` | ตรวจ request, แปลคำถามและบริบท, สรุปข้อมูล และจัดคำตอบ |
| `apps/api/features/assistant/` | สร้างเวกเตอร์ ค้นและบันทึกความจำของ Agent เชื่อม Z.ai หรือ OpenAI |
| `apps/api/features/knowledge/` | อ่านข้อความจากไฟล์ แบ่งส่วน และเก็บ/ค้นคลังความรู้ใน ChromaDB |
| `apps/api/features/databases/` | Explorer แบบอ่านอย่างเดียวของ PostgreSQL MongoDB Redis และ ChromaDB |
| `apps/api/features/analysis/` | ยอดรวมรายแผนกสำหรับ Qwen Code และอ่านบทวิเคราะห์จาก `/ot-web` ให้เว็บ |
| `packages/attendance/` | นำเข้า Excel จัดเก็บและอ่านข้อมูล PostgreSQL จับคู่สแกน คิด OT และคัดรายการผิดปกติ |
| `packages/contracts/ask.ts` | ชนิดข้อมูล API, ข้อความคำถามตัวอย่าง และรูปแบบวันที่/ตัวเลขที่ใช้ร่วมกัน |
| `test/` | ทดสอบกติกา, ข้อมูลตัวอย่าง, การถามต่อ, state และ HTTP |

ถ้าจะเพิ่มคำถามเกี่ยวกับ OT ให้เพิ่มรูปแบบใน `interpret.ts` คำนวณใน `analyze.ts` หรือโมดูลของโดเมน แล้วคืนค่า `Answer` จาก `answer.ts` เลือกใช้ `chart`, `table` และ `evidence` เดิมได้ทั้งสองจอ เพิ่มกรณีทดสอบใน `test/` หากเพิ่มงานคนละประเภทให้แยกโฟลเดอร์ใต้ `features/` และลงทะเบียนที่จุดเริ่มต้นของแต่ละฝั่ง

- `GET /api/catalog` ส่งช่วงเวลา แผนก แหล่งข้อมูลและจำนวนรายการที่ตรวจพบปัญหา
- `POST /api/ask` รับ JSON ตัวอย่าง `{"question":"ใครมี OT สูงสุด","context":{"month":"2026-11","department":"ผู้ช่วยดูแล"}}` ส่ง `context` จากคำตอบกลับไปกับคำถามต่อไป
- `@elitjs/log` และ `@elitjs/log/browser` บันทึกเฉพาะเหตุการณ์ทางเทคนิค เช่น ชื่อเส้นทาง สถานะ และเวลาประมวลผล โค้ดแอปไม่ส่งคำถามหรือรหัสพนักงานเข้า logger
- รัน `npm run check` เพื่อตรวจจำนวนบรรทัด โค้ดซ้ำ TypeScript การ build และชุดทดสอบ ตัวตรวจจับบล็อกตรงกัน 10 บรรทัดที่มีเนื้อหาหลังตัดช่องว่างหัวท้ายและ import ไม่ครอบคลุมตรรกะที่เขียนต่างรูป ตัวตรวจข้าม dependencies, build, cache และ coverage

## ขอบเขตการคำนวณ

ใช้ไฟล์ `1_*.xlsx`, `2_*.xlsx`, `3_*.xlsx` อย่างละหนึ่งไฟล์ในรูปแบบที่ให้มา เรียงชีตตารางเวรตามเดือนเริ่มจากสแกนแรก ใช้เวลาท้องถิ่นใน Excel วันที่เริ่มเวรเป็นวันนับ OT รวมถึงกะ N ที่ออกวันถัดไป ตัดสแกนซ้ำภายใน 60 วินาที ปรับรหัสที่มีช่องว่างและตัวพิมพ์ต่างกัน ตัดใบลาซ้ำตามรหัสและช่วงวัน

ข้อมูลไม่มีทิศทางการสแกน จึงสมมติว่าพนักงานที่มีเวร M ใช้กะกลางวันประจำ ที่เหลือใช้ D/N จับคู่เมื่อเข้าไม่เกิน ±1 ชั่วโมงจากต้นกะและออกไม่เกิน ±3 ชั่วโมงจากท้ายกะ ตัดรหัสนอกตาราง คู่ไม่สมบูรณ์ กะคลาดเคลื่อน และเวรที่ทับวันลาไว้รอตรวจ ไม่ใช้คำนวณค่าจ้าง

OT ปกตินับหลังจบกะ วัน OFF นับจากต้นกะถึงเวลาออกแล้วหักพัก 1 ชั่วโมง ปัดลงทีละ 30 นาที การจัดอันดับความผิดปกติใช้ชั่วโมงที่เพิ่มขึ้นเทียบเดือนก่อน การตรงกันของช่วงลาและเวรวันหยุดเป็นเพียงข้อสังเกต ต้องตรวจใบสลับเวรก่อนสรุปเหตุ

[คู่มือสำหรับหัวหน้างาน](GUIDE.md)
