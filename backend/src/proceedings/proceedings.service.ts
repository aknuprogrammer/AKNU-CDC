import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { mockDb, MockProceeding } from '../common/mock-db';
import { ProceedingsPdfParserService, ParsedProceedingResult } from './proceedings-pdf-parser.service';
import * as fs from 'fs';
import * as path from 'path';
import { Response } from 'express';

@Injectable()
export class ProceedingsService {
  private readonly logger = new Logger(ProceedingsService.name);

  constructor(private readonly pdfParser: ProceedingsPdfParserService) {}

  findAll(query?: { collegeId?: string; courseGroupId?: string; status?: string; academicYear?: string }) {
    let result = mockDb.proceedings;

    if (query?.collegeId) {
      result = result.filter((p) => p.collegeId === query.collegeId);
    }
    if (query?.courseGroupId && query.courseGroupId !== 'ALL') {
      result = result.filter((p) => p.courseGroupId === query.courseGroupId);
    }
    if (query?.status) {
      result = result.filter((p) => p.status === query.status);
    }
    if (query?.academicYear) {
      result = result.filter((p) => p.academicYear === query.academicYear);
    }

    return result.map((p) => {
      const college = mockDb.colleges.find((c) => c.id === p.collegeId);
      return {
        ...p,
        collegeName: college?.name || 'Unknown College',
        collegeCode: college?.code || '',
      };
    });
  }

  findOne(id: string) {
    const proceeding = mockDb.proceedings.find((p) => p.id === id);
    if (!proceeding) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }
    const college = mockDb.colleges.find((c) => c.id === proceeding.collegeId);
    return {
      ...proceeding,
      college,
    };
  }

  verifyQr(qrCode: string) {
    const proceeding = mockDb.proceedings.find(
      (p) => p.qrVerificationCode.toLowerCase() === qrCode.trim().toLowerCase(),
    );
    if (!proceeding) {
      throw new NotFoundException(`No authentic AKNU CDC proceeding found matching QR verification code: ${qrCode}`);
    }
    const college = mockDb.colleges.find((c) => c.id === proceeding.collegeId);
    return {
      valid: true,
      university: 'Adikavi Nannaya University, Rajamahendravaram',
      proceedingNumber: proceeding.proceedingNumber,
      collegeCode: college?.code,
      collegeName: college?.name,
      academicYear: proceeding.academicYear,
      courseGroup: proceeding.courseGroupId,
      status: proceeding.status,
      issuedAt: proceeding.issuedAt,
      dscSignatureHash: proceeding.dscSignatureHash,
      items: proceeding.items,
    };
  }

  createDraft(data: {
    collegeId: string;
    courseGroupId: string;
    academicYear?: string;
    templateType?: string;
    subject: string;
    bodyTemplate: string;
    conditions?: string;
    items: Array<{
      courseName: string;
      sanctionedIntake: number;
      convenorQuota: number;
      spotAdmission: number;
      managementQuota: number;
    }>;
    draftedById?: string;
  }) {
    const college = mockDb.colleges.find((c) => c.id === data.collegeId);
    if (!college) {
      throw new NotFoundException(`College ${data.collegeId} not found`);
    }

    const year = data.academicYear || '2026-27';
    const seq = mockDb.proceedings.length + 1;
    const proceedingNumber = `AKNU/CDC/AFFIL/${year}/${String(seq).padStart(3, '0')}`;
    const qrVerificationCode = `AKNU-PROC-${year.replace('-', '')}-${college.code}-${seq}`;

    const newProc: MockProceeding = {
      id: `proc-${Date.now()}`,
      proceedingNumber,
      academicYear: year,
      collegeId: data.collegeId,
      courseGroupId: data.courseGroupId,
      templateType: data.templateType || 'AFFILIATION',
      status: 'DRAFT',
      draftedById: data.draftedById,
      subject: data.subject,
      bodyTemplate: data.bodyTemplate,
      conditions: data.conditions || 'Standard AKNU CDC Affiliation and Admission regulations apply.',
      qrVerificationCode,
      createdAt: new Date().toISOString(),
      items: data.items || [],
    };

    mockDb.proceedings.push(newProc);
    mockDb.save();
    return newProc;
  }

  checkBySuperintendent(id: string, superintendentId: string) {
    const index = mockDb.proceedings.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }
    mockDb.proceedings[index].status = 'SUPERINTENDENT_CHECKED';
    mockDb.proceedings[index].superintendentId = superintendentId;
    mockDb.save();
    return mockDb.proceedings[index];
  }

  approveAndSign(id: string, approverId: string, signatureType: 'DSC' | 'SCANNED' = 'DSC') {
    const index = mockDb.proceedings.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }
    const proc = mockDb.proceedings[index];

    const dscHash = `SHA256:${Buffer.from(`${proc.proceedingNumber}-${Date.now()}-AKNU-DEAN`).toString('hex')}`;
    proc.status = 'ISSUED';
    proc.approvedById = approverId;
    proc.dscSignatureHash = dscHash;
    proc.issuedAt = new Date().toISOString();

    // Trigger notification to college principal
    const college = mockDb.colleges.find((c) => c.id === proc.collegeId);
    if (college) {
      mockDb.notifications.push({
        id: `notif-${Date.now()}`,
        collegeId: college.id,
        type: 'SMS',
        recipient: college.principalMobile,
        subject: `Affiliation Order Issued - ${proc.proceedingNumber}`,
        content: `Dear Principal, AKNU Affiliation Order ${proc.proceedingNumber} has been signed and issued to your college portal. Please acknowledge receipt. AKNURJ`,
        status: 'SENT',
        sentAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      });

      // Automatically sync approved proceeding items into college's official course intakes
      if (proc.items && proc.items.length > 0) {
        if (!college.courseIntakes) college.courseIntakes = [];
        if (!college.courseIds) college.courseIds = [];
        if (!college.streams) college.streams = [];

        proc.items.forEach((item) => {
          const foundCrs = mockDb.courses.find(
            (c) =>
              c.code.toLowerCase() === item.courseName.toLowerCase() ||
              c.name.toLowerCase().includes(item.courseName.toLowerCase()) ||
              c.id.toLowerCase() === item.courseName.toLowerCase(),
          );

          const courseId = foundCrs ? foundCrs.id : `crs-${item.courseName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
          const courseCode = foundCrs ? foundCrs.code : item.courseName.substring(0, 8).toUpperCase();
          const stream = foundCrs?.stream || proc.courseGroupId || 'UG';

          if (!college.courseIds!.includes(courseId)) {
            college.courseIds!.push(courseId);
          }
          if (!college.streams!.includes(stream)) {
            college.streams!.push(stream);
          }

          const existingIdx = college.courseIntakes!.findIndex(
            (ci) => ci.courseId === courseId || ci.courseCode.toLowerCase() === courseCode.toLowerCase(),
          );

          const entry = {
            courseId,
            courseCode,
            courseName: foundCrs ? foundCrs.name : item.courseName,
            stream,
            degreeType: foundCrs?.degreeType || 'Degree',
            branch: foundCrs?.branch || item.courseName,
            sanctionedIntake: item.sanctionedIntake,
            convenorQuota: item.convenorQuota,
            managementQuota: item.managementQuota,
            spotAdmission: item.spotAdmission || 0,
          };

          if (existingIdx !== -1) {
            college.courseIntakes![existingIdx] = entry;
          } else {
            college.courseIntakes!.push(entry);
          }
        });
      }
    }

    mockDb.save();
    return proc;
  }

  bulkApprove(ids: string[], approverId: string) {
    const results = [];
    for (const id of ids) {
      try {
        const approved = this.approveAndSign(id, approverId, 'DSC');
        results.push(approved);
      } catch (e) {
        // ignore single failure in batch
      }
    }
    return {
      success: true,
      count: results.length,
      proceedings: results,
    };
  }

  acknowledge(id: string, collegeUserId: string) {
    const index = mockDb.proceedings.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }
    mockDb.proceedings[index].status = 'ACKNOWLEDGED';
    mockDb.proceedings[index].acknowledgedAt = new Date().toISOString();
    mockDb.save();
    return mockDb.proceedings[index];
  }

  remove(id: string) {
    const index = mockDb.proceedings.findIndex((p) => p.id === id);
    if (index === -1) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }
    const removed = mockDb.proceedings.splice(index, 1)[0];

    // Safely delete associated PDF file from disk if present
    if (removed.pdfUrl) {
      try {
        const filePath = this.resolveProceedingFilePath(removed.pdfUrl);
        if (filePath && fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (err: any) {
        this.logger.warn(`Could not delete PDF file for proceeding ${id}: ${err.message}`);
      }
    }

    mockDb.save();
    return {
      success: true,
      message: `Proceeding ${removed.proceedingNumber} deleted successfully.`,
      removed,
    };
  }

  bulkRemove(ids: string[]) {
    let deletedCount = 0;
    const removedList = [];

    for (const id of ids) {
      const index = mockDb.proceedings.findIndex((p) => p.id === id);
      if (index !== -1) {
        const removed = mockDb.proceedings.splice(index, 1)[0];
        if (removed.pdfUrl) {
          try {
            const filePath = this.resolveProceedingFilePath(removed.pdfUrl);
            if (filePath && fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
          } catch (_) {}
        }
        removedList.push(removed);
        deletedCount++;
      }
    }

    if (deletedCount > 0) {
      mockDb.save();
    }

    return {
      success: true,
      count: deletedCount,
      message: `Successfully deleted ${deletedCount} proceedings.`,
    };
  }

  /**
   * Auto-matches an uploaded proceeding PDF to a registered college
   * by checking filename tokens (e.g. "362 - 19589 - SRI YN..."), PDF text college code, or college name.
   */
  private matchCollegeFromPdf(
    originalFileName: string,
    parsed: ParsedProceedingResult,
  ) {
    const cleanAlpha = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const baseName = path.basename(originalFileName, path.extname(originalFileName));
    const fileTokens = baseName.split(/[\s_\-,]+/).map((t) => t.trim()).filter(Boolean);

    // 1. Exact match on detectedCollegeCode in PDF text
    if (parsed.detectedCollegeCode) {
      const m = mockDb.colleges.find(
        (c) => c.code.toLowerCase() === parsed.detectedCollegeCode!.toLowerCase(),
      );
      if (m) return m;
    }

    // 2. Match college.code against filename tokens (e.g. "362 - ...", "001_...")
    for (const tok of fileTokens) {
      const m = mockDb.colleges.find(
        (c) =>
          c.code.toLowerCase() === tok.toLowerCase() ||
          c.code.replace(/^0+/, '') === tok.replace(/^0+/, ''),
      );
      if (m) return m;
    }

    // 3. Match college.code against proceeding number suffix (e.g. .../2026-27/362)
    const procLastSeg = parsed.proceedingNumber?.split('/').pop()?.trim();
    if (procLastSeg) {
      const m = mockDb.colleges.find(
        (c) => c.code.toLowerCase() === procLastSeg.toLowerCase(),
      );
      if (m) return m;
    }

    // 4. Match college name against PDF "To The Principal ..." text or filename
    const cleanFileName = cleanAlpha(baseName);
    const cleanDetectedName = cleanAlpha(parsed.detectedCollegeName || '');
    for (const c of mockDb.colleges) {
      const cleanColName = cleanAlpha(c.name);
      if (!cleanColName) continue;
      if (
        (cleanDetectedName && (cleanDetectedName.includes(cleanColName) || cleanColName.includes(cleanDetectedName))) ||
        cleanFileName.includes(cleanColName)
      ) {
        return c;
      }
    }

    return null;
  }

  /**
   * BULK PDF UPLOAD & AUTO-PARSE:
   * Accepts multiple official proceeding PDFs, parses each document,
   * auto-matches target college, and stores the uploaded PDFs on disk.
   */
  async bulkUploadAndParsePdfs(
    files: Array<{ buffer: Buffer; originalname: string }>,
    academicYear: string = '2026-27',
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one Proceeding PDF file is required.');
    }

    const baseUploads = ProceedingsService.getUploadsBaseDir();
    const uploadsDir = path.join(baseUploads, 'proceedings', academicYear);
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const results: Array<{
      tempKey: string;
      matched: boolean;
      college: { id: string; code: string; name: string; district: string } | null;
      fileMeta: {
        originalFileName: string;
        storedFileName: string;
        fileSizeBytes: number;
        relativeUrl: string;
      };
      parsedData: ParsedProceedingResult;
    }> = [];

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      const tempParsed = this.pdfParser.parseProceeding(file.buffer);
      const matchedCollege = this.matchCollegeFromPdf(file.originalname, tempParsed);

      // Re-parse with matched college hint if found
      const parsedData = matchedCollege
        ? this.pdfParser.parseProceeding(file.buffer, {
            code: matchedCollege.code,
            name: matchedCollege.name,
            address: matchedCollege.address,
            district: matchedCollege.district,
          })
        : tempParsed;

      const fileYear = parsedData.academicYear || academicYear;
      const yearDir = path.join(baseUploads, 'proceedings', fileYear);
      if (!fs.existsSync(yearDir)) {
        fs.mkdirSync(yearDir, { recursive: true });
      }

      const prefix = (matchedCollege?.code || path.basename(file.originalname, '.pdf').slice(0, 12))
        .replace(/[^a-zA-Z0-9]/g, '_');
      const safeYear = fileYear.replace(/[^a-zA-Z0-9]/g, '_');
      const storedFileName = `${prefix}_AKNU_Proceeding_${safeYear}_${Date.now()}_${idx}.pdf`;
      const storedFilePath = path.join(yearDir, storedFileName);

      fs.writeFileSync(storedFilePath, file.buffer);
      this.logger.log(`Bulk PDF saved: ${storedFilePath} (${file.originalname})`);

      results.push({
        tempKey: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        matched: !!matchedCollege,
        college: matchedCollege
          ? {
              id: matchedCollege.id,
              code: matchedCollege.code,
              name: matchedCollege.name,
              district: matchedCollege.district,
            }
          : null,
        fileMeta: {
          originalFileName: file.originalname,
          storedFileName,
          fileSizeBytes: file.buffer.length,
          relativeUrl: `/uploads/proceedings/${fileYear}/${storedFileName}`,
        },
        parsedData,
      });
    }

    return {
      success: true,
      totalUploaded: results.length,
      matchedCount: results.filter((r) => r.matched).length,
      unmatchedCount: results.filter((r) => !r.matched).length,
      items: results,
    };
  }

  /**
   * BULK PDF CONFIRM & ISSUE:
   * Commits a batch of parsed PDF proceedings and auto-syncs courses/intakes into each target college.
   */
  async confirmBulkProceedingPdfUploads(items: any[], userId?: string) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('No proceeding PDF items supplied for confirmation.');
    }

    const issuedProceedings: any[] = [];
    const errors: Array<{ fileName: string; error: string }> = [];

    for (const item of items) {
      try {
        const res = await this.confirmProceedingPdfUpload(item, userId);
        issuedProceedings.push(res.proceeding);
      } catch (err: any) {
        errors.push({
          fileName: item.originalFileName || item.proceedingNumber || 'Unknown PDF',
          error: err.message || 'Failed to confirm proceeding upload',
        });
      }
    }

    return {
      success: true,
      proceedingsCreated: issuedProceedings.length,
      errorsCount: errors.length,
      proceedings: issuedProceedings,
      errors,
    };
  }

  public static getUploadsBaseDir(): string {
    const candidateDirs = [
      path.resolve(process.cwd(), 'backend/uploads'),
      path.resolve(process.cwd(), 'uploads'),
      path.resolve(__dirname, '../../uploads'),
      path.resolve(__dirname, '../../../uploads'),
    ];
    for (const d of candidateDirs) {
      if (fs.existsSync(d)) {
        return d;
      }
    }
    const fallback = path.resolve(process.cwd(), 'backend/uploads');
    try {
      if (!fs.existsSync(fallback)) {
        fs.mkdirSync(fallback, { recursive: true });
      }
    } catch (_) {}
    return fallback;
  }

  /**
   * Resolves the actual physical path of an uploaded proceeding PDF file,
   * checking both root and backend subfolder locations.
   */
  public resolveProceedingFilePath(pdfUrl?: string): string | null {
    if (!pdfUrl) return null;

    const cleanRel = pdfUrl.replace(/^\//, '');
    const bName = path.basename(pdfUrl);

    const candidates = [
      pdfUrl,
      path.resolve(process.cwd(), cleanRel),
      path.resolve(process.cwd(), 'backend', cleanRel),
      path.resolve(__dirname, '../../..', cleanRel),
      path.resolve(__dirname, '../../../../backend', cleanRel),
      path.resolve(ProceedingsService.getUploadsBaseDir(), cleanRel.replace(/^uploads[\\/]/, '')),
      path.resolve(ProceedingsService.getUploadsBaseDir(), 'proceedings', bName),
    ];

    for (const c of candidates) {
      if (c && fs.existsSync(c)) {
        try {
          if (fs.statSync(c).isFile()) {
            return c;
          }
        } catch (_) {}
      }
    }

    // Deep search in uploads directories
    const searchDirs = [
      path.resolve(process.cwd(), 'backend/uploads/proceedings'),
      path.resolve(process.cwd(), 'uploads/proceedings'),
      path.resolve(ProceedingsService.getUploadsBaseDir(), 'proceedings'),
    ];

    for (const sDir of searchDirs) {
      if (fs.existsSync(sDir)) {
        try {
          const files = fs.readdirSync(sDir, { recursive: true });
          for (const f of files) {
            if (typeof f === 'string' && (f.endsWith(bName) || path.basename(f) === bName)) {
              const fullP = path.join(sDir, f);
              if (fs.existsSync(fullP) && fs.statSync(fullP).isFile()) {
                return fullP;
              }
            }
          }
        } catch (_) {}
      }
    }

    return null;
  }

  /**
   * PDF UPLOAD & AUTO-PARSE STEP 1:
   * Saves the raw PDF file and parses the 3-page AKNU format
   */
  async uploadAndParsePdf(
    collegeId: string,
    fileBuffer: Buffer,
    originalFileName: string,
    academicYear: string = '2026-27',
  ) {
    const college = mockDb.colleges.find((c) => c.id === collegeId || c.code.toLowerCase() === collegeId.toLowerCase());
    if (!college) {
      throw new NotFoundException(`College with ID or Code "${collegeId}" not found`);
    }

    // Ensure uploads directory exists in reliable location
    const baseUploads = ProceedingsService.getUploadsBaseDir();
    const uploadsDir = path.join(baseUploads, 'proceedings', academicYear);
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const safeCode = college.code.replace(/[^a-zA-Z0-9]/g, '_');
    const safeYear = academicYear.replace(/[^a-zA-Z0-9]/g, '_');
    const storedFileName = `${safeCode}_AKNU_Proceeding_${safeYear}_${Date.now()}.pdf`;
    const storedFilePath = path.join(uploadsDir, storedFileName);

    // Save physical file
    fs.writeFileSync(storedFilePath, fileBuffer);
    this.logger.log(`Saved proceeding PDF for College ${college.code} at: ${storedFilePath}`);

    // Parse proceeding document content
    const parsedData: ParsedProceedingResult = this.pdfParser.parseProceeding(fileBuffer, {
      code: college.code,
      name: college.name,
      address: college.address,
      district: college.district,
    });

    return {
      success: true,
      college: {
        id: college.id,
        code: college.code,
        name: college.name,
      },
      fileMeta: {
        originalFileName,
        storedFileName,
        fileSizeBytes: fileBuffer.length,
        relativeUrl: `/uploads/proceedings/${academicYear}/${storedFileName}`,
      },
      parsedData,
    };
  }

  /**
   * PDF CONFIRM & AUTO-SYNC STEP 2:
   * Commits the parsed proceeding order and automatically synchronizes
   * courses, streams, and sanctioned intakes into the college profile!
   */
  async confirmProceedingPdfUpload(
    dto: {
      collegeId: string;
      academicYear?: string;
      proceedingNumber?: string;
      stream?: string;
      items: Array<{
        courseCode?: string;
        courseName: string;
        degreeType?: string;
        branch?: string;
        stream?: string;
        medium?: string;
        sanctionedIntake: number;
        convenorQuota?: number;
        managementQuota?: number;
        spotAdmission?: number;
      }>;
      conditions?: string[];
      pdfUrl?: string;
      originalFileName?: string;
      fileSizeBytes?: number;
    },
    userId?: string,
  ) {
    const college = mockDb.colleges.find((c) => c.id === dto.collegeId || c.code.toLowerCase() === dto.collegeId.toLowerCase());
    if (!college) {
      throw new NotFoundException(`College ${dto.collegeId} not found`);
    }

    const year = dto.academicYear || '2026-27';
    const stream = (dto.stream || 'UG').toUpperCase();
    const proceedingNumber =
      dto.proceedingNumber ||
      `No. AKNU/CDC/${stream}/Cond.Affl/${year}/${college.code}`;

    const qrVerificationCode = `AKNU-PROC-${year.replace('-', '')}-${college.code}-${Date.now().toString().slice(-4)}`;
    const dscHash = `SHA256:${Buffer.from(`${proceedingNumber}-${Date.now()}-AKNU-VC-DEAN`).toString('hex')}`;

    // 1. Format & Aggregate Proceeding Items (Sum duplicate course intakes)
    const rawSourceItems = Array.isArray(dto.items) ? dto.items : [];

    // Aggregate any duplicate course appearances, summing their intakes
    const sourceItems = ProceedingsPdfParserService.aggregateCourses(rawSourceItems as any);

    const procItems = sourceItems.map((it) => {
      const intake = Number(it.sanctionedIntake) || 60;
      const cq = it.convenorQuota !== undefined ? Number(it.convenorQuota) : Math.round(intake * 0.7);
      const mq = it.managementQuota !== undefined ? Number(it.managementQuota) : Math.round(intake * 0.3);
      const sa = it.spotAdmission !== undefined ? Number(it.spotAdmission) : 0;
      return {
        courseName: it.courseName,
        sanctionedIntake: intake,
        convenorQuota: cq,
        spotAdmission: sa,
        managementQuota: mq,
      };
    });

    // 2. Create or Update Proceeding in Mock DB
    const existingIdx = mockDb.proceedings.findIndex((p) => p.collegeId === college.id && p.academicYear === year);

    const conditionsText = Array.isArray(dto.conditions)
      ? dto.conditions.join('\n\n')
      : typeof dto.conditions === 'string'
      ? dto.conditions
      : ProceedingsPdfParserService.OFFICIAL_CONDITIONS.join('\n\n');

    const procRecord: MockProceeding = {
      id: existingIdx !== -1 ? mockDb.proceedings[existingIdx].id : `proc-${Date.now()}`,
      proceedingNumber,
      academicYear: year,
      collegeId: college.id,
      courseGroupId: stream,
      templateType: 'AFFILIATION',
      status: 'ISSUED',
      draftedById: userId || 'usr-admin',
      approvedById: userId || 'usr-dean-cdc',
      dscSignatureHash: dscHash,
      issuedAt: new Date().toISOString(),
      subject: `Provisional Affiliation accorded for academic year ${year} to ${college.name}`,
      bodyTemplate: `In exercise of the powers conferred under the Act of this University, ${college.name} is hereby granted Conditional Affiliation for the academic year ${year} with the approved single major honours programs and sanctioned intakes placed hereunder.`,
      conditions: conditionsText,
      qrVerificationCode,
      pdfUrl: dto.pdfUrl,
      originalFileName: dto.originalFileName || `${college.code}_Affiliation_Order.pdf`,
      fileSizeBytes: dto.fileSizeBytes,
      createdAt: new Date().toISOString(),
      items: procItems,
    };

    if (existingIdx !== -1) {
      mockDb.proceedings[existingIdx] = procRecord;
    } else {
      mockDb.proceedings.push(procRecord);
    }

    // 3. AUTO-SYNC COURSES, STREAMS & SANCTIONED INTAKES INTO COLLEGE!
    if (!college.streams) college.streams = [];
    if (!college.streams.includes(stream)) {
      college.streams.push(stream);
    }

    if (!college.courseIds) college.courseIds = [];
    if (!college.courseIntakes) college.courseIntakes = [];

    sourceItems.forEach((item) => {
      // Find or create in master course catalog
      let crs = mockDb.courses.find(
        (c) =>
          c.code.toLowerCase() === (item.courseCode || '').toLowerCase() ||
          c.name.toLowerCase() === item.courseName.toLowerCase() ||
          c.name.toLowerCase().includes(item.courseName.toLowerCase()) ||
          ProceedingsPdfParserService.normalizeCourseKey(c.name) ===
            ProceedingsPdfParserService.normalizeCourseKey(item.courseName),
      );

      const degType = item.degreeType || 'B.Sc Honours';
      const branchName = item.branch || item.courseName;
      const courseCode = item.courseCode || crs?.code || `${stream}-${branchName.substring(0, 4)}`.toUpperCase().replace(/[^A-Z0-9]/g, '');

      if (!crs) {
        crs = {
          id: `crs-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          code: courseCode,
          name: item.courseName,
          stream: stream,
          courseGroup: stream,
          degreeType: degType,
          branch: branchName,
          durationYears: stream === 'UG' ? 3 : 2,
          degreeLevel: stream === 'UG' ? 'UG' : 'PG',
          isComputer: item.courseName.toLowerCase().includes('computer') || item.courseName.toLowerCase().includes('artificial intelligence') || item.courseName.toLowerCase().includes('data science'),
          defaultIntake: Number(item.sanctionedIntake) || 60,
          active: true,
        };
        mockDb.courses.push(crs);
      }

      if (!college.courseIds!.includes(crs.id)) {
        college.courseIds!.push(crs.id);
      }

      const intakeNum = Number(item.sanctionedIntake) || 60;
      const cqNum = item.convenorQuota !== undefined ? Number(item.convenorQuota) : Math.round(intakeNum * 0.7);
      const mqNum = item.managementQuota !== undefined ? Number(item.managementQuota) : Math.round(intakeNum * 0.3);

      const ciIdx = college.courseIntakes!.findIndex(
        (ci) =>
          ci.courseId === crs!.id ||
          ci.courseCode.toLowerCase() === courseCode.toLowerCase() ||
          ProceedingsPdfParserService.normalizeCourseKey(ci.courseName) ===
            ProceedingsPdfParserService.normalizeCourseKey(item.courseName),
      );
      const intakeEntry = {
        courseId: crs.id,
        courseCode: courseCode,
        courseName: item.courseName,
        stream: stream,
        degreeType: degType,
        branch: branchName,
        sanctionedIntake: intakeNum,
        convenorQuota: cqNum,
        managementQuota: mqNum,
        spotAdmission: 0,
      };

      if (ciIdx !== -1) {
        college.courseIntakes![ciIdx] = intakeEntry;
      } else {
        college.courseIntakes!.push(intakeEntry);
      }
    });

    // 4. Send SMS to Principal
    mockDb.notifications.push({
      id: `notif-${Date.now()}`,
      collegeId: college.id,
      type: 'SMS',
      recipient: college.principalMobile,
      subject: `Official Affiliation Order Uploaded - ${proceedingNumber}`,
      content: `Dear Principal, Official AKNU Affiliation Order ${proceedingNumber} has been uploaded and approved. Approved intake (${procItems.length} courses, ${procItems.reduce((s, c) => s + c.sanctionedIntake, 0)} seats) synced to your portal. Please view and download. AKNURJ`,
      status: 'SENT',
      sentAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });

    this.logger.log(
      `Successfully auto-synced proceeding ${proceedingNumber} with ${procItems.length} courses to College ${college.code} (${college.name})`,
    );

    mockDb.save();
    return {
      success: true,
      message: `Affiliation proceeding ${proceedingNumber} issued and courses auto-synced to ${college.name}!`,
      proceeding: procRecord,
      college: {
        id: college.id,
        code: college.code,
        name: college.name,
        streams: college.streams,
        courseIntakesCount: college.courseIntakes.length,
      },
    };
  }

  /**
   * STREAM PROCEEDING PDF FOR DOWNLOAD
   * Delivers the exact uploaded PDF from the admin to the College Principal portal.
   */
  async downloadProceedingPdf(id: string, res: Response) {
    const proc = mockDb.proceedings.find((p) => p.id === id || p.proceedingNumber === id);
    if (!proc) {
      throw new NotFoundException(`Proceeding ${id} not found`);
    }

    const college = mockDb.colleges.find((c) => c.id === proc.collegeId);
    let fileName = proc.originalFileName || `AKNU_Proceeding_${college?.code || 'Col'}_${proc.academicYear || '2026-27'}.pdf`;
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      fileName += '.pdf';
    }

    // 1. Locate and stream the exact official PDF uploaded by the administrator
    const resolvedPath = this.resolveProceedingFilePath(proc.pdfUrl);

    if (resolvedPath && fs.existsSync(resolvedPath)) {
      this.logger.log(`Serving uploaded proceeding PDF to client: ${resolvedPath} (${fs.statSync(resolvedPath).size} bytes)`);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return fs.createReadStream(resolvedPath).pipe(res);
    }

    // 2. Fallback: If no physical PDF was uploaded (e.g. manually drafted item), generate an official PDF using PDFKit
    this.logger.log(`No physical PDF found for proceeding ${id}. Generating official university PDF on the fly.`);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);

    // University Header
    doc.fontSize(16).font('Helvetica-Bold').text('ADIKAVI NANNAYA UNIVERSITY', { align: 'center' });
    doc.fontSize(10).font('Helvetica').text('RAJAMAHENDRAVARAM, EAST GODAVARI, ANDHRA PRADESH - 533296', { align: 'center' });
    doc.fontSize(11).font('Helvetica-Bold').text('COLLEGE DEVELOPMENT COUNCIL (CDC)', { align: 'center' });
    doc.moveDown(0.5);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#002147');
    doc.moveDown(0.5);

    // Proceeding Order Metadata
    doc.fontSize(10).font('Helvetica-Bold').text(`PROCEEDING NO: ${proc.proceedingNumber}`);
    doc.fontSize(9).font('Helvetica').text(`Academic Year: ${proc.academicYear} | Stream: ${proc.courseGroupId} | Date: ${new Date(proc.issuedAt || proc.createdAt).toLocaleDateString()}`);
    doc.text(`Target College: ${college?.name || 'Affiliated College'} (Code: ${college?.code || 'N/A'})`);
    doc.text(`Address: ${college?.address || 'Andhra Pradesh'}`);
    doc.moveDown(0.5);

    // Subject & Order
    doc.font('Helvetica-Bold').text('SUBJECT:');
    doc.font('Helvetica').text(proc.subject || `Provisional Affiliation Accorded for Academic Year ${proc.academicYear}`);
    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text('ORDER:');
    doc.font('Helvetica').text(proc.bodyTemplate || 'Conditional Affiliation is hereby granted for the approved single-major programmes and sanctioned intakes placed hereunder.');
    doc.moveDown(0.8);

    // Sanctioned Programmes Matrix Table
    doc.font('Helvetica-Bold').text('SANCTIONED SINGLE-MAJOR PROGRAMMES & INTAKE MATRIX:');
    doc.moveDown(0.3);

    doc.fontSize(9).font('Helvetica-Bold');
    doc.text('No.', 40, doc.y, { width: 30, continued: true });
    doc.text('Programme / Course', 70, doc.y, { width: 260, continued: true });
    doc.text('Intake', 330, doc.y, { width: 70, continued: true });
    doc.text('CQ (70%)', 400, doc.y, { width: 70, continued: true });
    doc.text('MQ (30%)', 470, doc.y, { width: 70 });
    doc.moveDown(0.2);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#888888');
    doc.moveDown(0.3);

    doc.font('Helvetica').fontSize(8.5);
    (proc.items || []).forEach((item, idx) => {
      doc.text(String(idx + 1), 40, doc.y, { width: 30, continued: true });
      doc.text(item.courseName, 70, doc.y, { width: 260, continued: true });
      doc.text(String(item.sanctionedIntake), 330, doc.y, { width: 70, continued: true });
      doc.text(String(item.convenorQuota), 400, doc.y, { width: 70, continued: true });
      doc.text(String(item.managementQuota), 470, doc.y, { width: 70 });
      doc.moveDown(0.2);
    });

    const totalIntake = (proc.items || []).reduce((sum, it) => sum + (it.sanctionedIntake || 0), 0);
    doc.moveDown(0.2);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#002147');
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('TOTAL SANCTIONED SEATS:', 70, doc.y, { width: 260, continued: true });
    doc.text(String(totalIntake), 330, doc.y, { width: 70 });
    doc.moveDown(0.8);

    // DSC Digital Signature Info
    doc.font('Helvetica-Bold').fontSize(9).text('AUTHENTICATION & DIGITAL SIGNATURE:');
    doc.font('Helvetica').fontSize(8).text(`DSC Signature Hash: ${proc.dscSignatureHash || 'SHA256:AKNU_CERTIFIED_SIGNATURE'}`);
    doc.text(`QR Verification Code: ${proc.qrVerificationCode}`);
    doc.text('Digitally Signed By: PROF. S. PRASANNA SREE (VICE-CHANCELLOR) / DEAN CDC');

    doc.end();
  }
}
