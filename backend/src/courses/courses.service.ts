import { Injectable, NotFoundException } from '@nestjs/common';
import { mockDb, MockCourse } from '../common/mock-db';

@Injectable()
export class CoursesService {
  findAll(courseGroup?: string, collegeId?: string) {
    if (collegeId) {
      const college = mockDb.colleges.find((c) => c.id === collegeId || c.code === collegeId);
      if (!college) {
        return [];
      }

      const sanctionedCourses: MockCourse[] = [];
      const seenKeys = new Set<string>();

      // 1. From college.courseIntakes
      if (college.courseIntakes && college.courseIntakes.length > 0) {
        for (const ci of college.courseIntakes) {
          let crs = mockDb.courses.find(
            (c) => c.id === ci.courseId || c.code.toLowerCase() === ci.courseCode.toLowerCase(),
          );
          if (!crs) {
            crs = {
              id: ci.courseId || `crs-${ci.courseCode.toLowerCase()}`,
              code: ci.courseCode,
              name: ci.courseName,
              stream: ci.stream || 'UG',
              courseGroup: ci.stream || 'UG',
              degreeType: ci.degreeType || 'Degree',
              branch: ci.branch || ci.courseName,
              durationYears: 3,
              degreeLevel: 'UG',
              isComputer: ci.courseName.toLowerCase().includes('computer'),
              defaultIntake: ci.sanctionedIntake || 60,
              active: true,
            };
            mockDb.courses.push(crs);
          }
          const key = (crs.code || crs.id).toLowerCase();
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            sanctionedCourses.push({
              ...crs,
              defaultIntake: ci.sanctionedIntake || crs.defaultIntake || 60,
            });
          }
        }
      }

      // 2. From college.courseIds
      if (college.courseIds && college.courseIds.length > 0) {
        for (const cid of college.courseIds) {
          const crs = mockDb.courses.find((c) => c.id === cid || c.code === cid);
          if (crs) {
            const key = (crs.code || crs.id).toLowerCase();
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              sanctionedCourses.push(crs);
            }
          }
        }
      }

      // 3. From approved proceedings for this college
      const procs = mockDb.proceedings.filter((p) => p.collegeId === college.id && p.status !== 'REJECTED');
      for (const p of procs) {
        for (const item of p.items || []) {
          const it = item as any;
          let crs = mockDb.courses.find(
            (c) =>
              c.name.toLowerCase() === item.courseName.toLowerCase() ||
              (it.courseCode && c.code.toLowerCase() === it.courseCode.toLowerCase()),
          );
          if (!crs) {
            const code = it.courseCode || `${p.courseGroupId || 'UG'}-${item.courseName.substring(0, 4)}`.toUpperCase().replace(/[^A-Z0-9]/g, '');
            crs = {
              id: `crs-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              code,
              name: item.courseName,
              stream: p.courseGroupId || 'UG',
              courseGroup: p.courseGroupId || 'UG',
              degreeType: it.degreeType || 'Degree',
              branch: it.branch || item.courseName,
              durationYears: 3,
              degreeLevel: 'UG',
              isComputer: item.courseName.toLowerCase().includes('computer'),
              defaultIntake: item.sanctionedIntake || 60,
              active: true,
            };
            mockDb.courses.push(crs);
          }
          const key = (crs.code || crs.id).toLowerCase();
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            sanctionedCourses.push({
              ...crs,
              defaultIntake: item.sanctionedIntake || crs.defaultIntake || 60,
            });
          }
        }
      }

      if (courseGroup && courseGroup !== 'ALL') {
        return sanctionedCourses.filter((c) => c.courseGroup === courseGroup || c.stream === courseGroup);
      }
      return sanctionedCourses;
    }

    if (courseGroup && courseGroup !== 'ALL') {
      return mockDb.courses.filter((c) => c.courseGroup === courseGroup);
    }
    return mockDb.courses;
  }

  findOne(id: string) {
    const course = mockDb.courses.find((c) => c.id === id || c.code === id);
    if (!course) {
      throw new NotFoundException(`Course ${id} not found`);
    }
    return course;
  }

  create(data: Partial<MockCourse>) {
    const stream = (data.stream || data.courseGroup || 'UG').toUpperCase();
    const degreeType = data.degreeType || (data.code ? data.code.split('-')[0] : 'Degree');
    const branch = data.branch || (data.code && data.code.includes('-') ? data.code.split('-')[1] : data.name || 'General');

    const newCourse: MockCourse = {
      id: data.id || `crs-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      code: data.code || `CRS-${Date.now()}`,
      name: data.name || `${degreeType} in ${branch}`,
      stream,
      courseGroup: stream,
      degreeType,
      branch,
      durationYears: Number(data.durationYears) || 3,
      degreeLevel: data.degreeLevel || (stream === 'PG' ? 'PG' : 'UG'),
      isComputer: !!data.isComputer,
      defaultIntake: Number(data.defaultIntake) || 60,
      active: true,
    };
    mockDb.courses.push(newCourse);
    mockDb.save();
    return newCourse;
  }

  bulkUpload(rows: Partial<MockCourse>[]) {
    const created: MockCourse[] = [];
    const errors: { row: number; error: string }[] = [];

    rows.forEach((row, idx) => {
      try {
        if (!row.code || !row.name) {
          errors.push({ row: idx + 1, error: 'Course Code and Course Name are required' });
          return;
        }
        const course = this.create(row);
        created.push(course);
      } catch (err: any) {
        errors.push({ row: idx + 1, error: err.message || 'Failed to create course' });
      }
    });

    mockDb.save();
    return {
      success: true,
      totalReceived: rows.length,
      importedCount: created.length,
      errorsCount: errors.length,
      imported: created,
      errors,
    };
  }

  update(id: string, data: Partial<MockCourse>) {
    const index = mockDb.courses.findIndex((c) => c.id === id || c.code === id);
    if (index === -1) {
      throw new NotFoundException(`Course ${id} not found`);
    }
    mockDb.courses[index] = { ...mockDb.courses[index], ...data };
    mockDb.save();
    return mockDb.courses[index];
  }

  remove(id: string) {
    const index = mockDb.courses.findIndex((c) => c.id === id || c.code === id);
    if (index === -1) {
      throw new NotFoundException(`Course ${id} not found`);
    }
    const removed = mockDb.courses.splice(index, 1)[0];
    mockDb.save();
    return { success: true, removed };
  }
}

