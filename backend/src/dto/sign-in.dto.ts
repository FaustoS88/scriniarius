import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class SignInDto {
  @ApiProperty({ description: 'The password set in .env' })
  @IsString()
  @IsNotEmpty()
  password!: string;
}
