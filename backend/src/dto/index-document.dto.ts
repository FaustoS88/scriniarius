import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsNotEmpty,
  IsArray,
  ArrayNotEmpty,
} from 'class-validator';

export class IndexDocumentDto {
  @ApiPropertyOptional({
    description:
      'Leave it out and OpenSearch makes a unique one; an empty id gets 400',
    example: 'harbour',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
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
