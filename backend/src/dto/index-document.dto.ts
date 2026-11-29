import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsArray,
  ArrayNotEmpty,
  Matches,
  ValidateBy,
} from 'class-validator';

export class IndexDocumentDto {
  @ApiPropertyOptional({
    description:
      'Leave it out and OpenSearch makes a unique one; an id that is empty, only spaces, not valid Unicode or over 512 bytes in UTF-8 gets 400',
    example: 'harbour',
  })
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: '$property must not be empty or only spaces' })
  // OpenSearch takes ids up to 512 bytes, and its client puts the id in the URL, where a lone surrogate (\p{Cs}) throws; IsByteLength throws on one too
  @ValidateBy({
    name: 'openSearchId',
    validator: {
      validate: (value) =>
        typeof value === 'string' &&
        !/\p{Cs}/u.test(value) &&
        Buffer.byteLength(value) <= 512,
      defaultMessage: () =>
        '$property must be valid Unicode and at most 512 bytes in UTF-8',
    },
  })
  id?: string;

  @ApiPropertyOptional({ example: 'harbour.pdf' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: 'Text indexed as it is' })
  @IsOptional()
  @IsString()
  body?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'In multipart, one part for each tag',
    example: ['sea', 'harbour'],
  })
  // One `tags` part in multipart arrives as a string, several as a list
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? [value] : value,
  )
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Stored with the document as it is' })
  @IsOptional()
  @IsString()
  published?: string;
}
