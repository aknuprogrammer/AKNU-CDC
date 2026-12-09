import { Injectable, UnauthorizedException, BadRequestException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { mockDb, MockUser } from '../common/mock-db';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private otpStore: Map<string, { code: string; expiresAt: Date; user: MockUser }> = new Map();

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async sendOtp(identifier: string, type?: 'UNIVERSITY' | 'COLLEGE') {
    const cleanId = identifier.trim().toLowerCase();
    this.logger.log(`Requesting OTP for identifier: ${cleanId} (type: ${type})`);

    let targetUser: MockUser | undefined;

    if (type === 'COLLEGE') {
      // Find college by code or principal email/phone
      let college = mockDb.colleges.find(
        (c) =>
          c.code.toLowerCase() === cleanId ||
          c.principalEmail.toLowerCase() === cleanId ||
          c.principalMobile === cleanId,
      );

      // If college does not exist in registry, require it to be registered first
      if (!college) {
        throw new BadRequestException(
          `College with code or contact "${identifier}" is not registered in the system yet. Please add or bulk upload the college in the University portal first.`,
        );
      }

      targetUser = mockDb.users.find((u) => u.collegeId === college!.id);
      if (!targetUser) {
        targetUser = {
          id: `usr-col-${college.code.toLowerCase()}`,
          email: college.principalEmail,
          phone: college.principalMobile,
          name: college.principalName,
          role: 'COLLEGE_PRINCIPAL',
          courseSection: 'ALL',
          collegeId: college.id,
          isActive: true,
        };
        mockDb.users.push(targetUser);
        mockDb.save();
      }
    } else {
      // Find university user by email or phone
      targetUser = mockDb.users.find(
        (u) => u.email.toLowerCase() === cleanId || u.phone === cleanId,
      );

      if (!targetUser) {
        throw new BadRequestException(`User with identifier "${identifier}" not found. Please use a registered AKNU account.`);
      }
    }

    // Generate 6-digit OTP
    const code = process.env.NODE_ENV === 'production'
      ? String(Math.floor(100000 + Math.random() * 900000))
      : (process.env.DEV_OTP_CODE || '123456');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    this.otpStore.set(cleanId, { code, expiresAt, user: targetUser });

    // Trigger DLT SMS provider and email
    const maskedMobile = targetUser.phone.slice(0, 2) + '******' + targetUser.phone.slice(-2);
    this.logger.log(`[DLT SMS Provider] Sent OTP to ${maskedMobile} for ${targetUser.name}`);

    return {
      success: true,
      message: `OTP sent to registered mobile (${maskedMobile}) & email.`,
      sentTo: maskedMobile,
      userName: targetUser.name,
      role: targetUser.role,
    };
  }

  async verifyOtp(identifier: string, otp: string) {
    const cleanId = identifier.trim().toLowerCase();
    const entry = this.otpStore.get(cleanId);

    let user: MockUser | undefined;

    if (entry && entry.expiresAt.getTime() > Date.now() && entry.code === otp) {
      user = entry.user;
      this.otpStore.delete(cleanId);
    }

    if (!user) {
      throw new UnauthorizedException('Invalid OTP or session expired. Please request a new OTP.');
    }

    const payload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      courseSection: user.courseSection,
      collegeId: user.collegeId,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'aknu_cdc_jwt_access_super_secret_key_2026_aknu',
      expiresIn: '8h',
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_REFRESH_SECRET || 'aknu_cdc_jwt_refresh_super_secret_key_2026_aknu',
      expiresIn: '7d',
    });

    const college = user.collegeId
      ? mockDb.colleges.find((c) => c.id === user.collegeId)
      : undefined;

    const resolvedCourses = college && college.courseIds && college.courseIds.length > 0
      ? mockDb.courses.filter((crs) => college.courseIds?.includes(crs.id) || college.courseIds?.includes(crs.code))
      : [];

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        name: user.name,
        role: user.role,
        courseSection: user.courseSection,
        collegeId: user.collegeId,
      },
      college: college ? { ...college, courses: resolvedCourses } : undefined,
    };
  }

  async universityPasswordLogin(identifier: string, password: string) {
    const cleanId = identifier.trim().toLowerCase();

    const targetUser = mockDb.users.find(
      (u) => !u.collegeId && (u.email.toLowerCase() === cleanId || u.phone === cleanId),
    );

    if (!targetUser) {
      throw new UnauthorizedException(
        `University account with email "${identifier}" not found. Please enter a registered official AKNU email.`,
      );
    }

    if (!password) {
      throw new BadRequestException('Password is required.');
    }

    const expectedPassword = targetUser.password || process.env.ADMIN_DEFAULT_PASSWORD || 'Aknu@2026';
    if (password !== expectedPassword) {
      throw new UnauthorizedException('Invalid official email or password.');
    }

    const payload = {
      sub: targetUser.id,
      email: targetUser.email,
      name: targetUser.name,
      role: targetUser.role,
      courseSection: targetUser.courseSection,
      collegeId: targetUser.collegeId,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'aknu_cdc_jwt_access_super_secret_key_2026_aknu',
      expiresIn: '8h',
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_REFRESH_SECRET || 'aknu_cdc_jwt_refresh_super_secret_key_2026_aknu',
      expiresIn: '7d',
    });

    return {
      success: true,
      accessToken,
      refreshToken,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        phone: targetUser.phone,
        name: targetUser.name,
        role: targetUser.role,
        courseSection: targetUser.courseSection,
        collegeId: targetUser.collegeId,
      },
    };
  }

  private findCollegeByIdentifier(identifier: string) {
    const cleanId = (identifier || '').trim().toLowerCase();
    let college = mockDb.colleges.find(
      (c) =>
        (c.code || '').trim().toLowerCase() === cleanId ||
        (c.principalEmail || '').trim().toLowerCase() === cleanId ||
        (c.principalMobile || '').trim() === cleanId,
    );

    if (!college) {
      const userMatch = mockDb.users.find(
        (u) => (u.email || '').trim().toLowerCase() === cleanId || (u.phone || '').trim() === cleanId,
      );
      if (userMatch && userMatch.collegeId) {
        college = mockDb.colleges.find((c) => c.id === userMatch.collegeId);
      }
    }

    return college;
  }

  private isValidFirstTimeTempPassword(password: string, college: any, user: any): boolean {
    const cleanPass = (password || '').trim();
    const code = (college.code || '').trim();
    const candidates = new Set<string>(
      [
        `Aknu@${code}`,
        `Aknu@${code.toUpperCase()}`,
        `Aknu@${code.toLowerCase()}`,
        college.tempPassword,
        user?.tempPassword,
      ]
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim()),
    );
    return candidates.has(cleanPass);
  }

  async collegePasswordLogin(identifier: string, password: string) {
    const college = this.findCollegeByIdentifier(identifier);

    if (!college) {
      throw new BadRequestException(
        `College with Code or Email "${identifier}" is not found in the registry. Please register the college in the University portal first.`,
      );
    }

    const cleanCode = (college.code || '').trim();

    // Find principal user
    let user = mockDb.users.find((u) => u.collegeId === college.id);
    if (!user) {
      user = {
        id: `usr-col-${cleanCode.toLowerCase()}`,
        email: college.principalEmail,
        phone: college.principalMobile,
        name: college.principalName,
        role: 'COLLEGE_PRINCIPAL',
        courseSection: 'ALL',
        collegeId: college.id,
        isActive: true,
        tempPassword: college.tempPassword || `Aknu@${cleanCode}`,
        mustChangePassword: college.mustChangePassword !== false,
      };
      mockDb.users.push(user);
      mockDb.save();
    } else if (college.principalName && user.name.startsWith('Principal (')) {
      user.name = college.principalName;
    }

    const mustChange = user.mustChangePassword !== false;

    if (mustChange) {
      // First-time login: verify against temporary password (always supports Aknu@<CollegeCode>)
      if (!this.isValidFirstTimeTempPassword(password, college, user)) {
        throw new UnauthorizedException(
          `Invalid temporary password. For first-time login, please use Aknu@${cleanCode}.`,
        );
      }
      return {
        success: true,
        mustChangePassword: true,
        identifier: cleanCode,
        collegeCode: cleanCode,
        collegeName: college.name,
        message: 'First time login. Please create a new permanent password.',
      };
    } else {
      // Subsequent logins: must check against updated new password only!
      if (!user.password || password !== user.password) {
        throw new UnauthorizedException('Invalid email or password. Please use your newly created password.');
      }

      // Generate active tokens
      const payload = {
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        courseSection: user.courseSection,
        collegeId: user.collegeId,
      };

      const accessToken = this.jwtService.sign(payload, {
        secret: process.env.JWT_ACCESS_SECRET || 'aknu_cdc_jwt_access_super_secret_key_2026_aknu',
        expiresIn: '8h',
      });

      const refreshToken = this.jwtService.sign(payload, {
        secret: process.env.JWT_REFRESH_SECRET || 'aknu_cdc_jwt_refresh_super_secret_key_2026_aknu',
        expiresIn: '7d',
      });

      const resolvedCourses = (college.courseIds && college.courseIds.length > 0)
        ? mockDb.courses.filter((crs) => college.courseIds?.includes(crs.id) || college.courseIds?.includes(crs.code))
        : [];

      return {
        success: true,
        mustChangePassword: false,
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          phone: user.phone,
          name: user.name,
          role: user.role,
          courseSection: user.courseSection,
          collegeId: user.collegeId,
        },
        college: {
          ...college,
          courses: resolvedCourses,
        },
      };
    }
  }

  async collegeUpdatePassword(identifier: string, currentPassword: string, newPassword: string) {
    const college = this.findCollegeByIdentifier(identifier);

    if (!college) {
      throw new BadRequestException(`College with identifier "${identifier}" not found.`);
    }

    const cleanCode = (college.code || '').trim();
    let user = mockDb.users.find((u) => u.collegeId === college.id);
    if (!user) {
      user = {
        id: `usr-col-${cleanCode.toLowerCase()}`,
        email: college.principalEmail,
        phone: college.principalMobile,
        name: `${college.principalName} (Principal)`,
        role: 'COLLEGE_PRINCIPAL',
        courseSection: 'ALL',
        collegeId: college.id,
        isActive: true,
        tempPassword: college.tempPassword || `Aknu@${cleanCode}`,
        mustChangePassword: true,
      };
      mockDb.users.push(user);
    }

    const isVerified =
      user.mustChangePassword !== false
        ? this.isValidFirstTimeTempPassword(currentPassword, college, user)
        : currentPassword === user.password;

    if (!isVerified) {
      throw new UnauthorizedException('Current temporary password verification failed.');
    }

    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters long.');
    }

    // Save permanent password and clear temporary status
    user.password = newPassword;
    user.mustChangePassword = false;
    user.tempPassword = undefined;

    college.password = newPassword;
    college.mustChangePassword = false;
    college.tempPassword = undefined;

    mockDb.save();
    this.logger.log(`[Auth] Password successfully updated for college ${college.code} (${user.email})`);

    // Generate tokens
    const payload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      courseSection: user.courseSection,
      collegeId: user.collegeId,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'aknu_cdc_jwt_access_super_secret_key_2026_aknu',
      expiresIn: '8h',
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: process.env.JWT_REFRESH_SECRET || 'aknu_cdc_jwt_refresh_super_secret_key_2026_aknu',
      expiresIn: '7d',
    });

    const resolvedCourses = (college.courseIds && college.courseIds.length > 0)
      ? mockDb.courses.filter((crs) => college.courseIds?.includes(crs.id) || college.courseIds?.includes(crs.code))
      : [];

    return {
      success: true,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        name: user.name,
        role: user.role,
        courseSection: user.courseSection,
        collegeId: user.collegeId,
      },
      college: {
        ...college,
        courses: resolvedCourses,
      },
      message: 'New password created successfully! You are now logged in.',
    };
  }

  async refreshToken(refreshToken: string) {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET || 'aknu_cdc_jwt_refresh_super_secret_key_2026_aknu',
      });

      const newAccessToken = this.jwtService.sign(
        {
          sub: payload.sub,
          email: payload.email,
          name: payload.name,
          role: payload.role,
          courseSection: payload.courseSection,
          collegeId: payload.collegeId,
        },
        {
          secret: process.env.JWT_ACCESS_SECRET || 'aknu_cdc_jwt_access_super_secret_key_2026_aknu',
          expiresIn: '8h',
        },
      );

      return { accessToken: newAccessToken };
    } catch (err) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  async getCurrentUser(userId: string) {
    const user = mockDb.users.find((u) => u.id === userId);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    const college = user.collegeId
      ? mockDb.colleges.find((c) => c.id === user.collegeId)
      : undefined;

    const resolvedCourses = college && college.courseIds && college.courseIds.length > 0
      ? mockDb.courses.filter((crs) => college.courseIds?.includes(crs.id) || college.courseIds?.includes(crs.code))
      : [];

    return { user, college: college ? { ...college, courses: resolvedCourses } : undefined };
  }
}
