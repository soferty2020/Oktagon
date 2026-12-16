import { Injectable } from '@nestjs/common';

import type { AthleteStatus, BeltGrade } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';

/** Данные профиля ребёнка для родителя (ADR-0027). */
export interface AthleteProfileRecord {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  birthDate: Date | null;
  status: AthleteStatus;
  beltGrade: BeltGrade;
  rank: string | null;
  beltAwardedAt: Date | null;
  photoPath: string | null;
  group: { id: string; name: string } | null;
  hall: { id: string; name: string } | null;
  trainers: Array<{ id: string; userId: string | null; displayName: string; isPrimary: boolean }>;
  /** Первое зачисление в группу. */
  startedOn: Date | null;
  activeFreeze: { startedOn: Date; endedOn: Date | null } | null;
}

/**
 * Профиль и фото спортсмена (ADR-0027).
 *
 * Отдельно от `AthletesRepository`: тот обслуживает карточку сотрудника с
 * контактами и заметками, а здесь — выборка для семьи и путь к фото.
 */
export abstract class AthleteProfileRepository {
  /** Привязан ли спортсмен к аккаунту: только такой аккаунт меняет фото. */
  abstract isLinked(userId: string, athleteId: string): Promise<boolean>;
  /** Путь к фото; `undefined` — спортсмена нет или он удалён. */
  abstract findPhotoPath(athleteId: string): Promise<string | null | undefined>;
  /** Записывает путь и возвращает прежний: старый файл удаляет вызывающий. */
  abstract replacePhotoPath(athleteId: string, path: string | null): Promise<string | null>;
  abstract findProfile(athleteId: string, today: Date): Promise<AthleteProfileRecord | null>;
}

@Injectable()
export class PrismaAthleteProfileRepository extends AthleteProfileRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async isLinked(userId: string, athleteId: string): Promise<boolean> {
    const link = await this.prisma.db.userAthlete.findFirst({
      where: { userId, athleteId, athlete: { archivedAt: null } },
      select: { id: true },
    });
    return link !== null;
  }

  async findPhotoPath(athleteId: string): Promise<string | null | undefined> {
    const athlete = await this.prisma.db.athlete.findFirst({
      where: { id: athleteId, archivedAt: null },
      select: { photoPath: true },
    });
    return athlete ? athlete.photoPath : undefined;
  }

  async replacePhotoPath(athleteId: string, path: string | null): Promise<string | null> {
    // Чтение и запись в одной транзакции под блокировкой строки: две загрузки
    // подряд не потеряют путь к файлу, который нужно удалить.
    return this.prisma.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ photo_path: string | null }>>`
        SELECT photo_path FROM athletes WHERE id = ${athleteId}::uuid FOR UPDATE`;
      await tx.athlete.update({ where: { id: athleteId }, data: { photoPath: path } });
      return rows[0]?.photo_path ?? null;
    });
  }

  async findProfile(athleteId: string, today: Date): Promise<AthleteProfileRecord | null> {
    const athlete = await this.prisma.db.athlete.findFirst({
      where: { id: athleteId, archivedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        middleName: true,
        birthDate: true,
        status: true,
        beltGrade: true,
        rank: true,
        beltAwardedAt: true,
        photoPath: true,
        hall: { select: { id: true, name: true } },
        memberships: {
          orderBy: { joinedAt: 'asc' },
          select: {
            state: true,
            joinedAt: true,
            group: {
              select: {
                id: true,
                name: true,
                hall: { select: { id: true, name: true } },
                trainers: {
                  where: { unassignedAt: null },
                  orderBy: { isPrimary: 'desc' },
                  select: {
                    isPrimary: true,
                    trainerProfile: {
                      select: { id: true, userId: true, displayName: true, isActive: true },
                    },
                  },
                },
              },
            },
          },
        },
        freezePeriods: {
          where: {
            startedOn: { lte: today },
            OR: [{ endedOn: null }, { endedOn: { gte: today } }],
          },
          orderBy: { startedOn: 'desc' },
          take: 1,
          select: { startedOn: true, endedOn: true },
        },
      },
    });

    if (!athlete) {
      return null;
    }

    // Текущая группа — последнее активное зачисление, как в карточке сотрудника.
    const active = athlete.memberships.filter((membership) => membership.state === 'ACTIVE').at(-1);
    const group = active?.group ?? null;

    return {
      id: athlete.id,
      firstName: athlete.firstName,
      lastName: athlete.lastName,
      middleName: athlete.middleName,
      birthDate: athlete.birthDate,
      status: athlete.status,
      beltGrade: athlete.beltGrade,
      rank: athlete.rank,
      beltAwardedAt: athlete.beltAwardedAt,
      photoPath: athlete.photoPath,
      group: group ? { id: group.id, name: group.name } : null,
      // Свой зал спортсмена старше зала группы (#66).
      hall: athlete.hall ?? group?.hall ?? null,
      trainers: (group?.trainers ?? [])
        .filter((link) => link.trainerProfile.isActive)
        .map((link) => ({
          id: link.trainerProfile.id,
          userId: link.trainerProfile.userId,
          displayName: link.trainerProfile.displayName,
          isPrimary: link.isPrimary,
        })),
      startedOn: athlete.memberships[0]?.joinedAt ?? null,
      activeFreeze: athlete.freezePeriods[0] ?? null,
    };
  }
}
