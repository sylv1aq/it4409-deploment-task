require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const app = express();

app.use(cors());
app.use(express.json());

// 1.2. Ket noi MongoDB
mongoose
  .connect(process.env.MONGO_URL || "", {
    serverSelectionTimeoutMS: 10000,
  })
  .then(async () => {
    await User.init(); // 1.8. Cho index email duy nhat duoc tao.
    console.log("Connected to MongoDB");
  })
  .catch((err) => console.error("MongoDB Error:", err.message));

const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, "Tên không được để trống"],
    minlength: [2, "Tên phải có ít nhất 2 ký tự"],
    trim: true,
  },
  age: {
    type: Number,
    required: [true, "Tuổi không được để trống"],
    min: [0, "Tuổi phải >= 0"],
    validate: { validator: Number.isInteger, message: "Tuổi phải là số nguyên" },
  },
  email: {
    type: String,
    required: [true, "Email không được để trống"],
    match: [/^\S+@\S+\.\S+$/, "Email không hợp lệ"],
    trim: true,
    lowercase: true,
    unique: true,
  },
  address: {
    type: String,
    trim: true,
  },
});
const User = mongoose.model("User", UserSchema);

// Chuan hoa tieng Viet (NFC, bo khoang trang thua, thong nhat vi tri dau)
const VIET_TONE_PAIRS = [
  ["oá", "óa"], ["oà", "òa"], ["oả", "ỏa"], ["oã", "õa"], ["oạ", "ọa"],
  ["oé", "óe"], ["oè", "òe"], ["oẻ", "ỏe"], ["oẽ", "õe"], ["oẹ", "ọe"],
  ["uý", "úy"], ["uỳ", "ùy"], ["uỷ", "ủy"], ["uỹ", "ũy"], ["uỵ", "ụy"],
];

function matchCase(source, target) {
  return [...target]
    .map((ch, i) => (source[i] && source[i] === source[i].toUpperCase() && source[i] !== source[i].toLowerCase()
      ? ch.toUpperCase()
      : ch))
    .join("");
}

function normalizeText(value) {
  if (typeof value !== "string") return value;
  let result = value.normalize("NFC").trim().replace(/\s+/g, " ");
  for (const [oldPair, newPair] of VIET_TONE_PAIRS) {
    const prefix = oldPair.startsWith("u") ? "(?<!q)" : "";
    const regex = new RegExp(`${prefix}${oldPair}(?!\\p{L})`, "giu");
    result = result.replace(regex, (m) => matchCase(m, newPair));
  }
  return result;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.normalize("NFC").trim().toLowerCase() : value;
}

function normalizeAge(age) {
  if (age === undefined) return undefined;
  if ((typeof age !== "number" && typeof age !== "string") || String(age).trim() === "") {
    return NaN;
  }
  return Number(String(age).trim());
}

function buildVietnameseRegex(str) {
  const escaped = str
    .normalize("NFC")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const pairs = [
    ["óa", "oá"], ["òa", "oà"], ["ỏa", "oả"], ["õa", "oã"], ["ọa", "oạ"],
    ["óe", "oé"], ["òe", "oè"], ["ỏe", "oẻ"], ["õe", "oẽ"], ["ọe", "oẹ"],
    ["úy", "uý"], ["ùy", "uỳ"], ["ủy", "uỷ"], ["ũy", "uỹ"], ["ụy", "uỵ"],
  ];

  let pattern = escaped;
  for (const [a, b] of pairs) {
    pattern = pattern.replace(new RegExp(`${a}|${b}`, "gi"), `(?:${a}|${b})`);
  }
  return pattern;
}

// 1.3. GET voi Pagination + Search
app.get("/api/users", async (req, res) => {
  try {
    // 1.8. Gioi han page >= 1 va limit 
    const page = Math.min(1000000, Math.max(1, parseInt(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 5));
    const search = (req.query.search || "").trim();
    const searchPattern = search ? buildVietnameseRegex(search) : "";
    const filter = searchPattern
      ? {
          $or: [
            { name: { $regex: searchPattern, $options: "i" } },
            { email: { $regex: searchPattern, $options: "i" } },
            { address: { $regex: searchPattern, $options: "i" } },
          ],
        }
      : {};
    const skip = (page - 1) * limit;

    // 1.8. Truy van song song
    const [users, total] = await Promise.all([
      User.find(filter).sort({ _id: 1 }).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);
    const totalPages = Math.ceil(total / limit);
    res.json({ page, limit, total, totalPages, data: users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 1.4. POST
app.post("/api/users", async (req, res) => {
  try {
    const name = normalizeText(req.body.name);
    const age = normalizeAge(req.body.age);
    const email = normalizeEmail(req.body.email);
    const address = normalizeText(req.body.address);

    if (age !== undefined && Number.isNaN(age)) {
      return res.status(400).json({ error: "Tuổi phải là số nguyên >= 0" });
    }
    const newUser = await User.create({ name, age, email, address });
    res.status(201).json({
      message: "Tạo người dùng thành công",
      data: newUser,
    });
  } catch (err) {
    res.status(400).json({ error: err.code === 11000 ? "Email đã tồn tại" : err.message });
  }
});

// 1.5. PUT
app.put("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ error: "ID không hợp lệ" });
    }
    const { name, age, email, address } = req.body;
    const normalizedAge = normalizeAge(age);
    if (normalizedAge !== undefined && Number.isNaN(normalizedAge)) {
      return res.status(400).json({ error: "Tuổi phải là số nguyên >= 0" });
    }

    // 1.8. Chi cap nhat truong duoc truyen len
    const updateData = {};
    if (name !== undefined) updateData.name = normalizeText(name);
    if (age !== undefined) updateData.age = normalizedAge;
    if (email !== undefined) updateData.email = normalizeEmail(email);
    if (address !== undefined) updateData.address = normalizeText(address);

    const updatedUser = await User.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true },
    );
    if (!updatedUser) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }
    res.json({ message: "Cập nhật người dùng thành công", data: updatedUser });
  } catch (err) {
    res.status(400).json({ error: err.code === 11000 ? "Email đã tồn tại" : err.message });
  }
});

// 1.6. DELETE
app.delete("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ error: "ID không hợp lệ" });
    }
    const deletedUser = await User.findByIdAndDelete(id);
    if (!deletedUser) {
      return res.status(404).json({ error: "Không tìm thấy người dùng" });
    }
    res.json({ message: "Xóa người dùng thành công" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Start server
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});