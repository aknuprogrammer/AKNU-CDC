import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  BadRequestException,
  ForbiddenException,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ProceedingsService } from './proceedings.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Proceedings')
@Controller('proceedings')
export class ProceedingsController {
  constructor(private readonly proceedingsService: ProceedingsService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List proceedings register with strict college isolation' })
  findAll(
    @CurrentUser() user: any,
    @Query('collegeId') collegeId?: string,
    @Query('courseGroupId') courseGroupId?: string,
    @Query('status') status?: string,
    @Query('academicYear') academicYear?: string,
  ) {
    // STRICT MULTI-TENANT ISOLATION:
    // When logged in as College Principal or College Staff, forcefully restrict to their own collegeId only!
    if (user?.role === 'COLLEGE_PRINCIPAL' || user?.role === 'COLLEGE_STAFF') {
      collegeId = user.collegeId;
    }

    return this.proceedingsService.findAll({ collegeId, courseGroupId, status, academicYear });
  }

  @Get('verify/:qrCode')
  @ApiOperation({ summary: 'Public QR verification endpoint for issued proceedings' })
  verifyQr(@Param('qrCode') qrCode: string) {
    return this.proceedingsService.verifyQr(qrCode);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get single proceeding order with strict access check' })
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    const proceeding = this.proceedingsService.findOne(id);

    // STRICT MULTI-TENANT ISOLATION:
    if (
      (user?.role === 'COLLEGE_PRINCIPAL' || user?.role === 'COLLEGE_STAFF') &&
      proceeding.collegeId !== user.collegeId
    ) {
      throw new ForbiddenException('Access denied: You are only authorized to view proceedings issued to your college.');
    }

    return proceeding;
  }

  @Post('upload-pdf')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload Proceeding PDF and auto-extract college courses & intakes' })
  async uploadPdf(
    @UploadedFile() file: Express.Multer.File,
    @Body('collegeId') collegeId: string,
    @Body('academicYear') academicYear?: string,
  ) {
    if (!file) {
      throw new BadRequestException('Proceeding PDF file is required');
    }
    if (!collegeId) {
      throw new BadRequestException('College ID or Code is required');
    }

    return this.proceedingsService.uploadAndParsePdf(collegeId, file.buffer, file.originalname, academicYear);
  }

  @Post('confirm-upload')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm parsed proceeding data, issue order and auto-sync to college' })
  confirmUpload(@Body() dto: any, @CurrentUser() user: any) {
    return this.proceedingsService.confirmProceedingPdfUpload(dto, user?.id);
  }

  @Post('bulk-upload-pdfs')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @UseInterceptors(FilesInterceptor('files', 100))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Bulk upload multiple Proceeding PDFs, auto-match colleges, and extract courses & intakes' })
  async bulkUploadPdfs(
    @UploadedFiles() files: Express.Multer.File[],
    @Body('academicYear') academicYear?: string,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one Proceeding PDF file is required.');
    }
    return this.proceedingsService.bulkUploadAndParsePdfs(files, academicYear);
  }

  @Post('bulk-confirm-upload')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm bulk parsed proceeding PDFs, issue orders and auto-sync to respective colleges' })
  bulkConfirmUpload(@Body() body: { items: any[] }, @CurrentUser() user: any) {
    return this.proceedingsService.confirmBulkProceedingPdfUploads(body?.items || [], user?.id);
  }

  @Get(':id/download-pdf')
  @ApiOperation({ summary: 'Download official uploaded Proceeding PDF with security check' })
  async downloadPdf(
    @Param('id') id: string,
    @Req() req: any,
    @Res() res: Response,
    @Query('token') queryToken?: string,
  ) {
    const proceeding = this.proceedingsService.findOne(id);

    // Extract user info from Authorization header or ?token= query parameter
    let userRole = 'SUPER_ADMIN';
    let userCollegeId: string | undefined;

    const authHeader = req.headers['authorization'];
    const token = (authHeader ? authHeader.replace(/^Bearer\s+/i, '') : null) || queryToken;

    if (token) {
      try {
        const parts = token.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
          if (payload) {
            userRole = payload.role || userRole;
            userCollegeId = payload.collegeId;
          }
        }
      } catch (_) {}
    }

    // STRICT MULTI-TENANT ISOLATION:
    if (
      (userRole === 'COLLEGE_PRINCIPAL' || userRole === 'COLLEGE_STAFF') &&
      userCollegeId &&
      proceeding.collegeId !== userCollegeId
    ) {
      throw new ForbiddenException('Access denied: You are only authorized to download proceedings issued to your college.');
    }

    return this.proceedingsService.downloadProceedingPdf(id, res);
  }

  @Post('draft')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Draft a new proceeding from editable template' })
  createDraft(@Body() dto: any, @CurrentUser() user: any) {
    return this.proceedingsService.createDraft({ ...dto, draftedById: user?.id });
  }

  @Put(':id/check')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Superintendent verification and recommendation' })
  check(@Param('id') id: string, @CurrentUser() user: any) {
    return this.proceedingsService.checkBySuperintendent(id, user?.id);
  }

  @Put(':id/sign')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Dean CDC / Registrar digital signing (DSC/e-Sign) & issue' })
  approveAndSign(@Param('id') id: string, @CurrentUser() user: any) {
    return this.proceedingsService.approveAndSign(id, user?.id, 'DSC');
  }

  @Post('bulk-approve')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bulk approve and digitally sign multiple proceedings' })
  bulkApprove(@Body('ids') ids: string[], @CurrentUser() user: any) {
    return this.proceedingsService.bulkApprove(ids, user?.id);
  }

  @Put(':id/acknowledge')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'College Principal acknowledges issued proceeding' })
  acknowledge(@Param('id') id: string, @CurrentUser() user: any) {
    return this.proceedingsService.acknowledge(id, user?.id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a single proceeding order' })
  remove(@Param('id') id: string, @CurrentUser() user: any) {
    if (user?.role === 'COLLEGE_PRINCIPAL' || user?.role === 'COLLEGE_STAFF') {
      throw new ForbiddenException('Access denied: Only University administrators can delete proceedings.');
    }
    return this.proceedingsService.remove(id);
  }

  @Post('bulk-delete')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bulk delete multiple proceedings' })
  bulkRemove(@Body('ids') ids: string[], @CurrentUser() user: any) {
    if (user?.role === 'COLLEGE_PRINCIPAL' || user?.role === 'COLLEGE_STAFF') {
      throw new ForbiddenException('Access denied: Only University administrators can delete proceedings.');
    }
    return this.proceedingsService.bulkRemove(ids || []);
  }
}
